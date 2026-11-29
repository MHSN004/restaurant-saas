import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import { localDay } from '../src/finance/time';
import { bearer, createTestApp, login, resetDatabase } from './helpers';

const ADMIN = { email: 'admin@platform.test', password: 'SuperSecret123!' };
const today = () => localDay(new Date(), 'Asia/Karachi');

describe('Phase 4 — expenses, finances, daily activity (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let http: ReturnType<typeof request>;
  let owner: string;
  let manager: string;
  let waiter: string;
  let kitchen: string;
  let ownerB: string;
  let itemId: string;
  let qr: string;

  /** Guest orders `qty` × Rs 400 and the waiter settles cash. */
  const sellCash = async (qty: number) => {
    const j = await http.post(`/public/tables/${qr}/join`).expect(200);
    const o = await http
      .post('/public/session/orders')
      .set(bearer(j.body.token))
      .send({ idempotencyKey: randomUUID(), items: [{ menuItemId: itemId, quantity: qty }] })
      .expect(201);
    return { sessionId: j.body.session.sessionId as string, token: j.body.token as string, orderId: o.body.id as string };
  };

  beforeAll(async () => {
    await resetDatabase();
    app = await createTestApp();
    prisma = app.get(PrismaService);
    http = request(app.getHttpServer());
    const admin = (await login(app, ADMIN.email, ADMIN.password)).accessToken;
    for (const [slug, email] of [
      ['multan-house', 'owner@mh.test'],
      ['quetta-cafe', 'owner@qc.test'],
    ]) {
      await http.post('/admin/restaurants').set(bearer(admin)).send({ name: slug, slug, owner: { name: 'Owner Person', email, password: 'OwnerPass123' } }).expect(201);
    }
    owner = (await login(app, 'owner@mh.test', 'OwnerPass123')).accessToken;
    ownerB = (await login(app, 'owner@qc.test', 'OwnerPass123')).accessToken;
    for (const [role, email] of [
      ['MANAGER', 'mgr@mh.test'],
      ['WAITER', 'waiter@mh.test'],
      ['KITCHEN', 'kitchen@mh.test'],
    ] as const) {
      await http.post('/staff').set(bearer(owner)).send({ name: `${role} Person`, email, password: 'StaffPass123', role }).expect(201);
    }
    manager = (await login(app, 'mgr@mh.test', 'StaffPass123')).accessToken;
    waiter = (await login(app, 'waiter@mh.test', 'StaffPass123')).accessToken;
    kitchen = (await login(app, 'kitchen@mh.test', 'StaffPass123')).accessToken;
    const cat = await http.post('/menu/categories').set(bearer(owner)).send({ name: 'Mains' }).expect(201);
    itemId = (await http.post('/menu/items').set(bearer(owner)).send({ categoryId: cat.body.id, name: 'Sohan Halwa', price: 40000 }).expect(201)).body.id;
    qr = (await http.post('/tables').set(bearer(owner)).send({ label: 'F1' }).expect(201)).body.qrToken;
  });

  afterAll(async () => {
    await app?.close();
  });

  describe('expenses', () => {
    let expenseId: string;

    it('only the owner manages expenses', async () => {
      const body = { category: 'Rent', amount: 5_000_000, spentOn: today() };
      await http.post('/expenses').set(bearer(manager)).send(body).expect(403);
      await http.post('/expenses').set(bearer(waiter)).send(body).expect(403);
      const res = await http.post('/expenses').set(bearer(owner)).send(body).expect(201);
      expect(res.body).toMatchObject({ category: 'Rent', amount: 5_000_000, spentOn: today() });
      expenseId = res.body.id;
    });

    it('validates amount, date and category', async () => {
      await http.post('/expenses').set(bearer(owner)).send({ category: 'Rent', amount: 0, spentOn: today() }).expect(400);
      await http.post('/expenses').set(bearer(owner)).send({ category: 'Rent', amount: 100, spentOn: '30/11/2026' }).expect(400);
      await http.post('/expenses').set(bearer(owner)).send({ category: '', amount: 100, spentOn: today() }).expect(400);
    });

    it('edits, lists with category filter and custom categories, deletes', async () => {
      await http.patch(`/expenses/${expenseId}`).set(bearer(owner)).send({ amount: 4_500_000, description: 'November rent' }).expect(200);
      await http.post('/expenses').set(bearer(owner)).send({ category: 'Ingredients', amount: 300_000, spentOn: today() }).expect(201);
      const tmp = await http.post('/expenses').set(bearer(owner)).send({ category: 'Generator diesel', amount: 100_000, spentOn: today() }).expect(201);
      const list = await http.get(`/expenses?from=${today()}&to=${today()}`).set(bearer(owner)).expect(200);
      expect(list.body.total).toBe(4_500_000 + 300_000 + 100_000);
      expect(list.body.categories).toEqual(expect.arrayContaining(['Rent', 'Ingredients', 'Generator diesel', 'Utilities']));
      const filtered = await http.get(`/expenses?from=${today()}&to=${today()}&category=Rent`).set(bearer(owner)).expect(200);
      expect(filtered.body.expenses).toHaveLength(1);
      expect(filtered.body.expenses[0].description).toBe('November rent');
      await http.delete(`/expenses/${tmp.body.id}`).set(bearer(owner)).expect(204);
      await http.delete(`/expenses/${tmp.body.id}`).set(bearer(owner)).expect(404);
    });

    it('rejects bad ranges', async () => {
      await http.get('/expenses?from=2026-12-01&to=2026-11-01').set(bearer(owner)).expect(400);
      await http.get('/expenses?from=2024-01-01&to=2026-11-01').set(bearer(owner)).expect(400);
    });

    it('is isolated per restaurant', async () => {
      const b = await http.get(`/expenses?from=${today()}&to=${today()}`).set(bearer(ownerB)).expect(200);
      expect(b.body.expenses).toEqual([]);
      const a = await prisma.expense.findFirstOrThrow({ where: { category: 'Rent' } });
      await http.patch(`/expenses/${a.id}`).set(bearer(ownerB)).send({ amount: 1 }).expect(404);
    });
  });

  describe('financial summary', () => {
    it('revenue, discounts, expenses and net profit add up', async () => {
      // Sale 1: cash settled by waiter (3 × 400 = Rs 1200)
      const s1 = await sellCash(3);
      await http.patch(`/orders/${s1.orderId}/status`).set(bearer(kitchen)).send({ status: 'PREPARING' }).expect(200);
      await http.patch(`/orders/${s1.orderId}/status`).set(bearer(kitchen)).send({ status: 'READY' }).expect(200);
      await http.patch(`/orders/${s1.orderId}/status`).set(bearer(waiter)).send({ status: 'SERVED' }).expect(200);
      await http.post(`/waiter/sessions/${s1.sessionId}/settle-cash`).set(bearer(waiter)).send({ idempotencyKey: randomUUID() }).expect(200);

      // Sale 2: digital (2 × 400 = Rs 800)
      await http
        .patch('/restaurant/payment-settings')
        .set(bearer(owner))
        .send({ digitalPaymentsEnabled: true, paymentAccountNumber: '03000000000' })
        .expect(200);
      const s2 = await sellCash(2);
      const p = await http.post('/public/session/pay').set(bearer(s2.token)).send({ method: 'DIGITAL', reference: 'TID-1', idempotencyKey: randomUUID() }).expect(200);
      await http.post(`/payments/${p.body.payment.id}/confirm`).set(bearer(waiter)).expect(200);

      // An unpaid table must not count.
      await sellCash(5);

      const res = await http.get(`/finance/summary?from=${today()}&to=${today()}`).set(bearer(owner)).expect(200);
      expect(res.body).toMatchObject({
        revenue: 200_000,
        cashRevenue: 120_000,
        digitalRevenue: 80_000,
        bills: 2,
        averageBill: 100_000,
        expenses: 4_800_000,
        netProfit: 200_000 - 4_800_000,
      });
      expect(res.body.expensesByCategory[0]).toEqual({ category: 'Rent', amount: 4_500_000 });
      expect(res.body.daily).toEqual([{ date: today(), revenue: 200_000, expenses: 4_800_000 }]);
    });

    it('only the owner sees money', async () => {
      await http.get(`/finance/summary?from=${today()}&to=${today()}`).set(bearer(manager)).expect(403);
      await http.get(`/finance/summary?from=${today()}&to=${today()}`).set(bearer(waiter)).expect(403);
      const b = await http.get(`/finance/summary?from=${today()}&to=${today()}`).set(bearer(ownerB)).expect(200);
      expect(b.body).toMatchObject({ revenue: 0, expenses: 0, bills: 0, netProfit: 0 });
    });

    it('builds a zero-filled daily series for longer ranges', async () => {
      const from = '2026-01-01';
      const res = await http.get(`/finance/summary?from=${from}&to=2026-01-07`).set(bearer(owner)).expect(200);
      expect(res.body.daily).toHaveLength(7);
      expect(res.body.revenue).toBe(0);
    });
  });

  describe('daily activity', () => {
    it('managers see today’s operations without money amounts', async () => {
      const res = await http.get('/activity').set(bearer(manager)).expect(200);
      expect(res.body.date).toBe(today());
      expect(res.body.orders).toMatchObject({ total: 3, served: 1, new: 2 });
      expect(res.body.paymentsConfirmed).toBe(2);
      expect(res.body.openTables).toBe(1);
      expect(res.body.totalTables).toBe(1);
      expect(res.body.avgPrepMinutes).not.toBeNull();
      expect(res.body.topItems[0]).toEqual({ name: 'Sohan Halwa', quantity: 10 });
      expect(res.body.feed.length).toBeGreaterThan(0);
      expect(res.body.feed.every((f: { meta: unknown }) => f.meta === null)).toBe(true);
      const ownerView = await http.get('/activity').set(bearer(owner)).expect(200);
      expect(ownerView.body.feed.some((f: { meta: unknown }) => f.meta !== null)).toBe(true);
    });

    it('waiters and other restaurants are kept out', async () => {
      await http.get('/activity').set(bearer(waiter)).expect(403);
      const b = await http.get('/activity').set(bearer(ownerB)).expect(200);
      expect(b.body.orders.total).toBe(0);
    });
  });
});
