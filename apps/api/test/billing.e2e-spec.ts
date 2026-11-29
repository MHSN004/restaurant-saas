import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import { TableTokenService } from '../src/realtime/table-token.service';
import { computeDiscount } from '@rs/shared';
import { bearer, createTestApp, login, resetDatabase } from './helpers';

const ADMIN = { email: 'admin@platform.test', password: 'SuperSecret123!' };

describe('Phase 3 — billing, payments, loyalty, reviews (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let http: ReturnType<typeof request>;
  let owner: string;
  let manager: string;
  let waiter: string;
  let kitchen: string;
  let ownerB: string;
  let itemId: string; // Rs 500
  const tables: Record<string, { id: string; qrToken: string }> = {};

  const join = async (label: string) => {
    const res = await http.post(`/public/tables/${tables[label].qrToken}/join`).expect(200);
    return { token: res.body.token as string, sessionId: res.body.session.sessionId as string };
  };
  const order = (token: string, qty = 2) =>
    http
      .post('/public/session/orders')
      .set(bearer(token))
      .send({ idempotencyKey: randomUUID(), items: [{ menuItemId: itemId, quantity: qty }] })
      .expect(201);
  const pay = (token: string, body: Record<string, unknown>) =>
    http.post('/public/session/pay').set(bearer(token)).send({ idempotencyKey: randomUUID(), ...body });

  beforeAll(async () => {
    await resetDatabase();
    app = await createTestApp();
    prisma = app.get(PrismaService);
    http = request(app.getHttpServer());
    const admin = (await login(app, ADMIN.email, ADMIN.password)).accessToken;
    for (const [slug, email] of [
      ['islamabad-eats', 'owner@ie.test'],
      ['peshawar-grill', 'owner@pg.test'],
    ]) {
      await http
        .post('/admin/restaurants')
        .set(bearer(admin))
        .send({ name: slug, slug, owner: { name: 'Owner Person', email, password: 'OwnerPass123' } })
        .expect(201);
    }
    owner = (await login(app, 'owner@ie.test', 'OwnerPass123')).accessToken;
    ownerB = (await login(app, 'owner@pg.test', 'OwnerPass123')).accessToken;
    for (const [role, email] of [
      ['MANAGER', 'mgr@ie.test'],
      ['WAITER', 'waiter@ie.test'],
      ['KITCHEN', 'kitchen@ie.test'],
    ] as const) {
      await http.post('/staff').set(bearer(owner)).send({ name: `${role} Person`, email, password: 'StaffPass123', role }).expect(201);
    }
    manager = (await login(app, 'mgr@ie.test', 'StaffPass123')).accessToken;
    waiter = (await login(app, 'waiter@ie.test', 'StaffPass123')).accessToken;
    kitchen = (await login(app, 'kitchen@ie.test', 'StaffPass123')).accessToken;

    const cat = await http.post('/menu/categories').set(bearer(owner)).send({ name: 'Mains' }).expect(201);
    itemId = (await http.post('/menu/items').set(bearer(owner)).send({ categoryId: cat.body.id, name: 'Karahi', price: 50000 }).expect(201)).body.id;
    for (const label of ['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7']) {
      tables[label] = (await http.post('/tables').set(bearer(owner)).send({ label }).expect(201)).body;
    }
  });

  afterAll(async () => {
    await app?.close();
  });

  describe('payment settings', () => {
    it('only the owner can change them, and digital needs details first', async () => {
      await http.patch('/restaurant/payment-settings').set(bearer(manager)).send({ digitalPaymentsEnabled: true }).expect(403);
      const res = await http.patch('/restaurant/payment-settings').set(bearer(owner)).send({ digitalPaymentsEnabled: true }).expect(409);
      expect(res.body.code).toBe('PAYMENT_DETAILS_REQUIRED');
    });

    it('guests cannot pay digitally until enabled', async () => {
      const { token } = await join('P1');
      await order(token);
      const res = await pay(token, { method: 'DIGITAL', reference: 'TXN12345' }).expect(400);
      expect(res.body.code).toBe('DIGITAL_DISABLED');
      await http
        .patch('/restaurant/payment-settings')
        .set(bearer(owner))
        .send({ digitalPaymentsEnabled: true, paymentAccountTitle: 'Islamabad Eats', paymentAccountNumber: '03001234567' })
        .expect(200);
      const s = await http.get('/public/session').set(bearer(token)).expect(200);
      expect(s.body.paymentInfo).toMatchObject({ digitalPaymentsEnabled: true, paymentAccountNumber: '03001234567' });
    });
  });

  describe('cash payment', () => {
    it('guest requests cash → waiter sees it → confirms → table freed, session closed', async () => {
      const { token, sessionId } = await join('P2');
      await order(token, 3); // Rs 1500
      const s = await pay(token, { method: 'CASH' }).expect(200);
      expect(s.body.bill).toMatchObject({ status: 'PAYMENT_REQUESTED', total: 150000 });
      expect(s.body.payment).toMatchObject({ method: 'CASH', status: 'PENDING', amount: 150000 });

      // Bill is locked: no new guest orders, no cancellations.
      const blocked = await http
        .post('/public/session/orders')
        .set(bearer(token))
        .send({ idempotencyKey: randomUUID(), items: [{ menuItemId: itemId, quantity: 1 }] })
        .expect(409);
      expect(blocked.body.code).toBe('BILL_LOCKED');
      const ord = await prisma.order.findFirstOrThrow({ where: { sessionId } });
      expect((await http.patch(`/orders/${ord.id}/status`).set(bearer(owner)).send({ status: 'CANCELLED' }).expect(409)).body.code).toBe('BILL_LOCKED');

      // Double "pay" is refused.
      expect((await pay(token, { method: 'CASH' }).expect(409)).body.code).toBe('PAYMENT_PENDING');

      const board = await http.get('/waiter/board').set(bearer(waiter)).expect(200);
      const pending = board.body.pendingPayments.find((p: { sessionId: string }) => p.sessionId === sessionId);
      expect(pending).toMatchObject({ method: 'CASH', amount: 150000, tableLabel: 'P2' });

      await http.post(`/payments/${pending.id}/confirm`).set(bearer(kitchen)).expect(403);
      const ok = await http.post(`/payments/${pending.id}/confirm`).set(bearer(waiter)).expect(200);
      expect(ok.body).toEqual({ ok: true, offerCode: null }); // cash earns no offer
      await http.post(`/payments/${pending.id}/confirm`).set(bearer(waiter)).expect(409);

      const after = await http.get('/public/session').set(bearer(token)).expect(200);
      expect(after.body).toMatchObject({ status: 'CLOSED', bill: { status: 'PAID' }, payment: { status: 'CONFIRMED' }, offer: null });
      expect((await prisma.diningTable.findUniqueOrThrow({ where: { id: tables.P2.id } })).status).toBe('AVAILABLE');

      // Scanning again starts a fresh session.
      const fresh = await join('P2');
      expect(fresh.sessionId).not.toBe(sessionId);
    });

    it('waiter can settle cash directly; refuses empty bills and double settlement', async () => {
      const { token, sessionId } = await join('P3');
      const key = randomUUID();
      expect((await http.post(`/waiter/sessions/${sessionId}/settle-cash`).set(bearer(waiter)).send({ idempotencyKey: key }).expect(409)).body.code).toBe('NOTHING_TO_PAY');
      await order(token, 1);
      await http.post(`/waiter/sessions/${sessionId}/settle-cash`).set(bearer(waiter)).send({ idempotencyKey: key }).expect(200);
      await http.post(`/waiter/sessions/${sessionId}/settle-cash`).set(bearer(waiter)).send({ idempotencyKey: key }).expect(200); // idempotent retry
      expect((await http.post(`/waiter/sessions/${sessionId}/settle-cash`).set(bearer(waiter)).send({ idempotencyKey: randomUUID() }).expect(409)).body.code).toBe('BILL_PAID');
      const payments = await prisma.payment.count({ where: { bill: { sessionId } } });
      expect(payments).toBe(1);
    });

    it('nothing to pay on an empty session', async () => {
      const { token } = await join('P4');
      expect((await pay(token, { method: 'CASH' }).expect(409)).body.code).toBe('NOTHING_TO_PAY');
    });
  });

  describe('digital payment + loyalty offer', () => {
    let offerCode: string;

    it('managers create loyalty offers; validation enforced', async () => {
      await http.post('/offers').set(bearer(waiter)).send({ title: 'x', discountType: 'PERCENT', discountValue: 10 }).expect(403);
      await http.post('/offers').set(bearer(manager)).send({ title: 'Too much', discountType: 'PERCENT', discountValue: 95 }).expect(400);
      await http
        .post('/offers')
        .set(bearer(manager))
        .send({ title: '15% off your next visit', description: 'Show this code', discountType: 'PERCENT', discountValue: 15, validDays: 30 })
        .expect(201);
    });

    it('digital requires a transaction ID', async () => {
      const { token } = await join('P5');
      await order(token, 2);
      expect((await pay(token, { method: 'DIGITAL' }).expect(400)).body.code).toBe('VALIDATION_FAILED');
    });

    it('guest pays digitally, staff verify, guest gets an offer code', async () => {
      const { token } = await join('P1'); // has an order from earlier (Rs 1000)
      const s = await pay(token, { method: 'DIGITAL', reference: 'raast-998877' }).expect(200);
      expect(s.body.payment).toMatchObject({ method: 'DIGITAL', provider: 'manual_qr', reference: 'RAAST-998877', status: 'PENDING' });
      const res = await http.post(`/payments/${s.body.payment.id}/confirm`).set(bearer(waiter)).expect(200);
      offerCode = res.body.offerCode;
      expect(offerCode).toMatch(/^[A-Z2-9]{8}$/);
      const after = await http.get('/public/session').set(bearer(token)).expect(200);
      expect(after.body.offer).toMatchObject({ code: offerCode, status: 'VALID', discountType: 'PERCENT', discountValue: 15 });
    });

    it('the offer has a public page; push subscription is stored', async () => {
      const page = await http.get(`/public/offers/${offerCode.toLowerCase()}`).expect(200);
      expect(page.body).toMatchObject({ code: offerCode, status: 'VALID', pushAvailable: true, restaurant: { slug: 'islamabad-eats' } });
      expect(page.body.vapidPublicKey).toBeTruthy();
      await http.get('/public/offers/NOPE0000').expect(404);
      await http.get('/public/offers/bad!').expect(404);
      await http
        .post(`/public/offers/${offerCode}/push`)
        .send({ endpoint: 'https://push.example.com/abc', keys: { p256dh: 'x'.repeat(40), auth: 'y'.repeat(16) } })
        .expect(200);
      await http.post(`/public/offers/${offerCode}/push`).send({ endpoint: 'not-a-url', keys: {} }).expect(400);
      const list = await http.get('/offers').set(bearer(owner)).expect(200);
      expect(list.body.subscribers).toBe(1);
      expect(list.body.offers[0]).toMatchObject({ issued: 1, redeemed: 0 });
    });

    it('coupon gives the discount on the next visit, once only; cancelling releases it', async () => {
      const { token } = await join('P6');
      await order(token, 4); // Rs 2000
      const s = await pay(token, { method: 'CASH', couponCode: offerCode.toLowerCase() }).expect(200);
      const discount = computeDiscount(200000, 'PERCENT', 15);
      expect(s.body.bill).toMatchObject({ subtotal: 200000, discount, total: 200000 - discount });
      expect(s.body.payment.amount).toBe(200000 - discount);

      // Guest switches their mind: cancel releases the coupon and restores the total.
      const c = await http.post('/public/session/pay/cancel').set(bearer(token)).expect(200);
      expect(c.body.bill).toMatchObject({ status: 'OPEN', discount: 0, total: 200000 });
      expect(c.body.payment).toBeNull();

      // Use it for real, then it can't be used again.
      const s2 = await pay(token, { method: 'CASH', couponCode: offerCode }).expect(200);
      await http.post(`/payments/${s2.body.payment.id}/confirm`).set(bearer(waiter)).expect(200);
      const { token: t2 } = await join('P7');
      await order(t2, 1);
      expect((await pay(t2, { method: 'CASH', couponCode: offerCode }).expect(409)).body.code).toBe('COUPON_USED');
      const page = await http.get(`/public/offers/${offerCode}`).expect(200);
      expect(page.body.status).toBe('REDEEMED');
    });

    it('rejects unknown, expired and other-restaurant coupons', async () => {
      const { token } = await join('P7');
      expect((await pay(token, { method: 'CASH', couponCode: 'ZZZZZZZZ' }).expect(409)).body.code).toBe('COUPON_INVALID');

      // Expired coupon
      const offer = await prisma.loyaltyOffer.findFirstOrThrow();
      const bill = await prisma.bill.findFirstOrThrow({ where: { status: 'PAID' } });
      await prisma.offerIssue.create({
        data: { restaurantId: offer.restaurantId, offerId: offer.id, billId: bill.id, code: 'EXPIRED22', expiresAt: new Date(Date.now() - 1000) },
      });
      expect((await pay(token, { method: 'CASH', couponCode: 'EXPIRED22' }).expect(409)).body.code).toBe('COUPON_EXPIRED');

      // Restaurant B's coupon is invisible to restaurant A (RLS).
      const rB = await prisma.restaurant.findUniqueOrThrow({ where: { slug: 'peshawar-grill' } });
      const offerB = await prisma.loyaltyOffer.create({ data: { restaurantId: rB.id, title: 'B', discountType: 'FLAT', discountValue: 1000 } });
      const tableB = await prisma.diningTable.create({ data: { restaurantId: rB.id, label: 'X', qrToken: 'b-table-qr-token-0001' } });
      const sessB = await prisma.tableSession.create({ data: { restaurantId: rB.id, tableId: tableB.id, status: 'CLOSED' } });
      const billB = await prisma.bill.create({ data: { restaurantId: rB.id, sessionId: sessB.id, tableId: tableB.id, status: 'PAID' } });
      await prisma.offerIssue.create({ data: { restaurantId: rB.id, offerId: offerB.id, billId: billB.id, code: 'BCOUPON2', expiresAt: new Date(Date.now() + 86_400_000) } });
      expect((await pay(token, { method: 'CASH', couponCode: 'BCOUPON2' }).expect(409)).body.code).toBe('COUPON_INVALID');
    });

    it('staff can reject a digital payment that did not arrive; bill reopens', async () => {
      const { token } = await join('P5'); // has Rs 1000 order
      const s = await pay(token, { method: 'DIGITAL', reference: 'FAKE0001' }).expect(200);
      await http.post(`/payments/${s.body.payment.id}/reject`).set(bearer(waiter)).send({ reason: 'Not received' }).expect(200);
      const after = await http.get('/public/session').set(bearer(token)).expect(200);
      expect(after.body).toMatchObject({ status: 'OPEN', bill: { status: 'OPEN' }, payment: null });
      // Guest can now order more and pay again.
      await order(token, 1);
      await pay(token, { method: 'CASH' }).expect(200);
    });

    it('another restaurant cannot confirm these payments or see the offers', async () => {
      const p = await prisma.payment.findFirstOrThrow({ where: { status: 'PENDING' } });
      await http.post(`/payments/${p.id}/confirm`).set(bearer(ownerB)).expect(404);
      const offers = await http.get('/offers').set(bearer(ownerB)).expect(200);
      expect(offers.body.offers.map((o: { title: string }) => o.title)).toEqual(['B']);
    });

    it('offers with issued codes cannot be deleted, only turned off', async () => {
      const offer = await prisma.loyaltyOffer.findFirstOrThrow({ where: { title: '15% off your next visit' } });
      expect((await http.delete(`/offers/${offer.id}`).set(bearer(owner)).expect(409)).body.code).toBe('OFFER_ISSUED');
      await http.patch(`/offers/${offer.id}`).set(bearer(owner)).send({ isActive: false }).expect(200);
    });

    it('broadcast works with zero reachable subscribers (fake endpoint is pruned or counted as failed)', async () => {
      const res = await http.post('/offers/broadcast').set(bearer(manager)).send({ title: 'Weekend deal', body: '20% off this Sunday' }).expect(200);
      expect(res.body.sent).toBe(0);
    });
  });

  describe('reviews', () => {
    it('only after paying, once per visit, ratings 1–5', async () => {
      const open = await join('P4');
      await order(open.token, 1);
      expect((await http.post('/public/session/review').set(bearer(open.token)).send({ foodRating: 5, serviceRating: 5 }).expect(409)).body.code).toBe('NOT_PAID');

      const paid = await prisma.tableSession.findFirstOrThrow({ where: { tableId: tables.P2.id, status: 'CLOSED' } });
      const token = await app.get(TableTokenService).sign({ sid: paid.id, rid: paid.restaurantId, tid: paid.tableId });
      await http.post('/public/session/review').set(bearer(token)).send({ foodRating: 6, serviceRating: 3 }).expect(400);
      await http.post('/public/session/review').set(bearer(token)).send({ foodRating: 2, serviceRating: 4, comment: 'Karahi was cold' }).expect(201);
      expect((await http.post('/public/session/review').set(bearer(token)).send({ foodRating: 5, serviceRating: 5 }).expect(409)).body.code).toBe('ALREADY_REVIEWED');
      const s = await http.get('/public/session').set(bearer(token)).expect(200);
      expect(s.body.reviewed).toBe(true);
    });

    it('managers see averages and low ratings first; waiters cannot', async () => {
      await http.get('/reviews').set(bearer(waiter)).expect(403);
      const all = await http.get('/reviews').set(bearer(manager)).expect(200);
      expect(all.body).toMatchObject({ count: 1, avgFood: 2, avgService: 4, lowCount: 1 });
      expect(all.body.reviews[0]).toMatchObject({ comment: 'Karahi was cold', tableLabel: 'P2' });
      const low = await http.get('/reviews?low=true').set(bearer(owner)).expect(200);
      expect(low.body.reviews).toHaveLength(1);
      const b = await http.get('/reviews').set(bearer(ownerB)).expect(200);
      expect(b.body.count).toBe(0);
    });
  });
});
