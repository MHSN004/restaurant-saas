import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { io, type Socket } from 'socket.io-client';
import type { AddressInfo } from 'node:net';
import { PrismaService } from '../src/prisma/prisma.service';
import { bearer, createTestApp, login, resetDatabase } from './helpers';

const ADMIN = { email: 'admin@platform.test', password: 'SuperSecret123!' };

describe('Phase 2 — menu, tables, QR ordering, kitchen & waiter (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let http: ReturnType<typeof request>;
  let baseUrl: string;

  let owner: string;
  let kitchen: string;
  let waiter: string;
  let ownerB: string;
  let restaurantId: string;

  let mainsId: string;
  let burger: { id: string; price: number; modifierGroups: { id: string; modifiers: { id: string; name: string; priceDelta: number }[] }[] };
  let fries: { id: string };
  let soldOut: { id: string };
  let tableA1: { id: string; qrToken: string };
  let tableA2: { id: string; qrToken: string };
  let tableB1: { id: string; qrToken: string };
  let itemB: { id: string };

  beforeAll(async () => {
    await resetDatabase();
    app = await createTestApp();
    await app.listen(0);
    const port = (app.getHttpServer().address() as AddressInfo).port;
    baseUrl = `http://127.0.0.1:${port}`;
    prisma = app.get(PrismaService);
    http = request(app.getHttpServer());

    const admin = (await login(app, ADMIN.email, ADMIN.password)).accessToken;
    const mk = async (slug: string, email: string) => {
      const res = await http
        .post('/admin/restaurants')
        .set(bearer(admin))
        .send({ name: slug, slug, owner: { name: 'Owner Person', email, password: 'OwnerPass123' } })
        .expect(201);
      return res.body.id as string;
    };
    restaurantId = await mk('karachi-kitchen', 'owner@kk.test');
    await mk('lahore-lounge', 'owner@ll.test');
    owner = (await login(app, 'owner@kk.test', 'OwnerPass123')).accessToken;
    ownerB = (await login(app, 'owner@ll.test', 'OwnerPass123')).accessToken;

    for (const [role, email] of [
      ['KITCHEN', 'kitchen@kk.test'],
      ['WAITER', 'waiter@kk.test'],
    ] as const) {
      await http.post('/staff').set(bearer(owner)).send({ name: `${role} Person`, email, password: 'StaffPass123', role }).expect(201);
    }
    kitchen = (await login(app, 'kitchen@kk.test', 'StaffPass123')).accessToken;
    waiter = (await login(app, 'waiter@kk.test', 'StaffPass123')).accessToken;
  });

  afterAll(async () => {
    await app?.close();
  });

  describe('menu management', () => {
    it('creates categories and items with option groups (prices in paisa)', async () => {
      const cat = await http.post('/menu/categories').set(bearer(owner)).send({ name: 'Mains', sortOrder: 1 }).expect(201);
      mainsId = cat.body.id;

      const b = await http
        .post('/menu/items')
        .set(bearer(owner))
        .send({
          categoryId: mainsId,
          name: 'Zinger Burger',
          price: 65000,
          isFeatured: true,
          modifierGroups: [
            { name: 'Size', minSelect: 1, maxSelect: 1, modifiers: [{ name: 'Regular' }, { name: 'Large', priceDelta: 15000 }] },
            { name: 'Extras', minSelect: 0, maxSelect: 2, modifiers: [{ name: 'Cheese', priceDelta: 5000 }, { name: 'Jalapeño', priceDelta: 3000 }, { name: 'Egg', priceDelta: 4000 }] },
          ],
        })
        .expect(201);
      burger = b.body;
      expect(burger.modifierGroups).toHaveLength(2);

      fries = (await http.post('/menu/items').set(bearer(owner)).send({ categoryId: mainsId, name: 'Fries', price: 25000 }).expect(201)).body;
      soldOut = (
        await http.post('/menu/items').set(bearer(owner)).send({ categoryId: mainsId, name: 'Biryani', price: 55000, isAvailable: false }).expect(201)
      ).body;
    });

    it('validates menu input', async () => {
      await http.post('/menu/items').set(bearer(owner)).send({ categoryId: mainsId, name: 'Bad', price: 10.5 }).expect(400);
      await http
        .post('/menu/items')
        .set(bearer(owner))
        .send({ categoryId: mainsId, name: 'Bad', price: 100, modifierGroups: [{ name: 'X', minSelect: 3, maxSelect: 1, modifiers: [{ name: 'a' }] }] })
        .expect(400);
      await http.post('/menu/items').set(bearer(owner)).send({ categoryId: randomUUID(), name: 'Ghost', price: 100 }).expect(404);
    });

    it('enforces menu permissions', async () => {
      await http.post('/menu/categories').set(bearer(waiter)).send({ name: 'Nope' }).expect(403);
      await http.post('/menu/categories').set(bearer(kitchen)).send({ name: 'Nope' }).expect(403);
      // Kitchen may mark an item sold out, but not edit it.
      await http.patch(`/menu/items/${fries.id}/availability`).set(bearer(kitchen)).send({ isAvailable: true }).expect(200);
      await http.patch(`/menu/items/${fries.id}`).set(bearer(kitchen)).send({ price: 1 }).expect(403);
    });

    it('partial category updates do not reset other fields', async () => {
      const c = await http.post('/menu/categories').set(bearer(owner)).send({ name: 'Drinks', sortOrder: 7, isActive: false }).expect(201);
      const renamed = await http.patch(`/menu/categories/${c.body.id}`).set(bearer(owner)).send({ name: 'Cold drinks' }).expect(200);
      expect(renamed.body).toMatchObject({ name: 'Cold drinks', sortOrder: 7, isActive: false });
      await http.patch(`/menu/categories/${c.body.id}`).set(bearer(owner)).send({}).expect(400);
      await http.delete(`/menu/categories/${c.body.id}`).set(bearer(owner)).expect(204);
    });

    it('refuses to delete a category that still has items', async () => {
      const res = await http.delete(`/menu/categories/${mainsId}`).set(bearer(owner)).expect(409);
      expect(res.body.code).toBe('CATEGORY_NOT_EMPTY');
    });

    it('isolates menus between restaurants', async () => {
      await http.patch(`/menu/items/${burger.id}`).set(bearer(ownerB)).send({ price: 1 }).expect(404);
      const list = await http.get('/menu').set(bearer(ownerB)).expect(200);
      expect(list.body).toEqual([]);
      const catB = await http.post('/menu/categories').set(bearer(ownerB)).send({ name: 'B food' }).expect(201);
      itemB = (await http.post('/menu/items').set(bearer(ownerB)).send({ categoryId: catB.body.id, name: 'Nihari', price: 70000 }).expect(201)).body;
      // Owner A cannot put an item into restaurant B's category.
      await http.post('/menu/items').set(bearer(owner)).send({ categoryId: catB.body.id, name: 'Sneaky', price: 1 }).expect(404);
    });
  });

  describe('tables & QR codes', () => {
    it('creates tables singly and in bulk with unique, unguessable QR tokens', async () => {
      tableA1 = (await http.post('/tables').set(bearer(owner)).send({ label: 'A1', seats: 4 }).expect(201)).body;
      expect(tableA1.qrToken).toMatch(/^[A-Za-z0-9_-]{22}$/);
      const bulk = await http.post('/tables/bulk').set(bearer(owner)).send({ prefix: 'T', from: 1, to: 5 }).expect(201);
      expect(bulk.body).toEqual({ created: 5, skipped: 0 });
      const again = await http.post('/tables/bulk').set(bearer(owner)).send({ prefix: 'T', from: 4, to: 6 }).expect(201);
      expect(again.body).toEqual({ created: 1, skipped: 2 });
      await http.post('/tables').set(bearer(owner)).send({ label: 'A1' }).expect(409);
      tableA2 = (await http.post('/tables').set(bearer(owner)).send({ label: 'A2' }).expect(201)).body;
      tableB1 = (await http.post('/tables').set(bearer(ownerB)).send({ label: 'B1' }).expect(201)).body;
    });

    it('rotating a QR code invalidates the old one', async () => {
      const t = (await http.post('/tables').set(bearer(owner)).send({ label: 'ROT' }).expect(201)).body;
      const rotated = await http.post(`/tables/${t.id}/rotate-qr`).set(bearer(owner)).expect(201);
      expect(rotated.body.qrToken).not.toBe(t.qrToken);
      const old = await http.get(`/public/tables/${t.qrToken}`).expect(404);
      expect(old.body.code).toBe('QR_INVALID');
      await http.get(`/public/tables/${rotated.body.qrToken}`).expect(200);
    });
  });

  describe('customer QR flow', () => {
    let token: string;
    let sessionId: string;

    it('rejects invalid, malformed and inactive QR codes', async () => {
      expect((await http.get('/public/tables/doesnotexist-0000000000').expect(404)).body.code).toBe('QR_INVALID');
      expect((await http.get('/public/tables/<script>').expect(404)).body.code).toBe('QR_INVALID');
      const t = (await http.post('/tables').set(bearer(owner)).send({ label: 'OFF' }).expect(201)).body;
      await http.patch(`/tables/${t.id}`).set(bearer(owner)).send({ isActive: false }).expect(200);
      expect((await http.get(`/public/tables/${t.qrToken}`).expect(404)).body.code).toBe('TABLE_INACTIVE');
      expect((await http.post(`/public/tables/${t.qrToken}/join`).expect(404)).body.code).toBe('TABLE_INACTIVE');
    });

    it('shows the branded menu with featured items; unavailable items are flagged', async () => {
      const res = await http.get(`/public/tables/${tableA1.qrToken}`).expect(200);
      expect(res.body.restaurant).toMatchObject({ id: restaurantId, currency: 'PKR' });
      expect(res.body.restaurant).not.toHaveProperty('status');
      expect(res.body.table).toEqual({ id: tableA1.id, label: 'A1' });
      expect(res.body.featured.map((i: { name: string }) => i.name)).toEqual(['Zinger Burger']);
      const all = res.body.categories.flatMap((c: { items: { name: string; isAvailable: boolean }[] }) => c.items);
      expect(all.find((i: { name: string }) => i.name === 'Biryani').isAvailable).toBe(false);
      expect(all.map((i: { name: string }) => i.name)).not.toContain('Nihari'); // other tenant
    });

    it('two phones scanning at once end up in the same session', async () => {
      const [a, b] = await Promise.all([
        http.post(`/public/tables/${tableA1.qrToken}/join`).expect(200),
        http.post(`/public/tables/${tableA1.qrToken}/join`).expect(200),
      ]);
      expect(a.body.session.sessionId).toBe(b.body.session.sessionId);
      token = a.body.token;
      sessionId = a.body.session.sessionId;
      expect(a.body.session.bill).toMatchObject({ status: 'OPEN', total: 0 });
      const open = await prisma.tableSession.count({ where: { tableId: tableA1.id, status: 'OPEN' } });
      expect(open).toBe(1);
    });

    it('requires a valid table token to order', async () => {
      await http.post('/public/session/orders').send({ idempotencyKey: randomUUID(), items: [] }).expect(401);
      await http.post('/public/session/orders').set(bearer(owner)).send({ idempotencyKey: randomUUID(), items: [] }).expect(401);
    });

    it('prices orders on the server, including options', async () => {
      const large = burger.modifierGroups[0].modifiers.find((m) => m.name === 'Large')!;
      const cheese = burger.modifierGroups[1].modifiers.find((m) => m.name === 'Cheese')!;
      const res = await http
        .post('/public/session/orders')
        .set(bearer(token))
        .send({
          idempotencyKey: randomUUID(),
          notes: 'No onions',
          items: [
            { menuItemId: burger.id, quantity: 2, modifierIds: [large.id, cheese.id] },
            { menuItemId: fries.id, quantity: 1 },
          ],
        })
        .expect(201);
      // (650 + 150 + 50) * 2 + 250 = 1950 rupees
      expect(res.body.total).toBe(195000);
      expect(res.body).toMatchObject({ status: 'NEW', source: 'CUSTOMER', number: 1, table: { label: 'A1' } });
      expect(res.body.items[0]).toMatchObject({ name: 'Zinger Burger', unitPrice: 85000, lineTotal: 170000 });

      const session = await http.get('/public/session').set(bearer(token)).expect(200);
      expect(session.body.bill.total).toBe(195000);
      expect(session.body.orders).toHaveLength(1);
    });

    it('validates required/max options, foreign items and sold-out items', async () => {
      const send = (items: unknown[]) =>
        http.post('/public/session/orders').set(bearer(token)).send({ idempotencyKey: randomUUID(), items });
      const size = burger.modifierGroups[0].modifiers;
      const extras = burger.modifierGroups[1].modifiers;

      expect((await send([{ menuItemId: burger.id, quantity: 1 }]).expect(400)).body.code).toBe('INVALID_OPTIONS'); // size required
      expect(
        (await send([{ menuItemId: burger.id, quantity: 1, modifierIds: [size[0].id, size[1].id] }]).expect(400)).body.code,
      ).toBe('INVALID_OPTIONS'); // max 1 size
      expect(
        (await send([{ menuItemId: burger.id, quantity: 1, modifierIds: [size[0].id, ...extras.map((e) => e.id)] }]).expect(400)).body.code,
      ).toBe('INVALID_OPTIONS'); // max 2 extras
      expect((await send([{ menuItemId: fries.id, quantity: 1, modifierIds: [size[0].id] }]).expect(400)).body.code).toBe('INVALID_OPTIONS');
      expect((await send([{ menuItemId: soldOut.id, quantity: 1 }]).expect(409)).body.code).toBe('ITEM_UNAVAILABLE');
      expect((await send([{ menuItemId: itemB.id, quantity: 1 }]).expect(400)).body.code).toBe('ITEM_NOT_FOUND'); // other tenant
      await send([]).expect(400);
      await send([{ menuItemId: fries.id, quantity: 0 }]).expect(400);
      await send([{ menuItemId: fries.id, quantity: 51 }]).expect(400);
    });

    it('is idempotent: a retried submission does not create a duplicate order', async () => {
      const key = randomUUID();
      const body = { idempotencyKey: key, items: [{ menuItemId: fries.id, quantity: 1 }] };
      const [r1, r2] = await Promise.all([
        http.post('/public/session/orders').set(bearer(token)).send(body),
        http.post('/public/session/orders').set(bearer(token)).send(body),
      ]);
      expect([r1.status, r2.status].sort()).toEqual([200, 201]);
      expect(r1.body.id).toBe(r2.body.id);
      const r3 = await http.post('/public/session/orders').set(bearer(token)).send(body).expect(200);
      expect(r3.body.id).toBe(r1.body.id);
      const bill = await prisma.bill.findFirstOrThrow({ where: { sessionId } });
      expect(bill.total).toBe(195000 + 25000); // charged once
    });

    it('call-waiter flags the table for staff', async () => {
      await http.post('/public/session/assist').set(bearer(token)).expect(200);
      const board = await http.get('/waiter/board').set(bearer(waiter)).expect(200);
      expect(board.body.tables.find((t: { id: string }) => t.id === tableA1.id).status).toBe('NEEDS_ASSISTANCE');
      const ack = await http.post(`/waiter/tables/${tableA1.id}/acknowledge`).set(bearer(waiter)).expect(200);
      expect(ack.body.status).toBe('OCCUPIED');
    });

    it('blocks ordering while the restaurant is suspended', async () => {
      const admin = (await login(app, ADMIN.email, ADMIN.password)).accessToken;
      await http.patch(`/admin/restaurants/${restaurantId}/status`).set(bearer(admin)).send({ status: 'SUSPENDED' }).expect(200);
      expect((await http.get(`/public/tables/${tableA2.qrToken}`).expect(403)).body.code).toBe('RESTAURANT_UNAVAILABLE');
      await http.post('/public/session/orders').set(bearer(token)).send({ idempotencyKey: randomUUID(), items: [{ menuItemId: fries.id, quantity: 1 }] }).expect(403);
      await http.patch(`/admin/restaurants/${restaurantId}/status`).set(bearer(admin)).send({ status: 'ACTIVE' }).expect(200);
      // Staff tokens were revoked by suspension; sign in again.
      owner = (await login(app, 'owner@kk.test', 'OwnerPass123')).accessToken;
      kitchen = (await login(app, 'kitchen@kk.test', 'StaffPass123')).accessToken;
      waiter = (await login(app, 'waiter@kk.test', 'StaffPass123')).accessToken;
    });
  });

  describe('kitchen → waiter flow with live updates', () => {
    let kitchenSocket: Socket;
    let waiterSocket: Socket;
    let customerSocket: Socket;
    let customerToken: string;

    const connect = (token: string) =>
      new Promise<Socket>((resolve, reject) => {
        const s = io(baseUrl, { auth: { token }, transports: ['websocket'], forceNew: true, reconnection: false });
        s.once('ready', () => resolve(s));
        s.once('auth_error', () => reject(new Error('auth_error')));
        s.once('connect_error', reject);
      });
    const next = (s: Socket, event: string) =>
      new Promise<Record<string, unknown>>((resolve, reject) => {
        const t = setTimeout(() => reject(new Error(`timeout waiting for ${event}`)), 5000);
        s.once(event, (p) => {
          clearTimeout(t);
          resolve(p);
        });
      });

    beforeAll(async () => {
      const join = await http.post(`/public/tables/${tableA2.qrToken}/join`).expect(200);
      customerToken = join.body.token;
      [kitchenSocket, waiterSocket, customerSocket] = await Promise.all([connect(kitchen), connect(waiter), connect(customerToken)]);
    });

    afterAll(() => {
      [kitchenSocket, waiterSocket, customerSocket].forEach((s) => s?.close());
    });

    it('rejects sockets with no or bad tokens', async () => {
      await expect(connect('nonsense')).rejects.toThrow();
    });

    it('new order reaches the kitchen live; status changes reach waiter and customer', async () => {
      const kitchenEvent = next(kitchenSocket, 'order.created');
      const order = await http
        .post('/public/session/orders')
        .set(bearer(customerToken))
        .send({ idempotencyKey: randomUUID(), items: [{ menuItemId: fries.id, quantity: 3 }] })
        .expect(201);
      expect(await kitchenEvent).toMatchObject({ orderId: order.body.id, tableLabel: 'A2' });

      const queue = await http.get('/kitchen/orders').set(bearer(kitchen)).expect(200);
      expect(queue.body.map((o: { id: string }) => o.id)).toContain(order.body.id);

      await http.patch(`/orders/${order.body.id}/status`).set(bearer(kitchen)).send({ status: 'PREPARING' }).expect(200);

      const waiterEvent = next(waiterSocket, 'order.updated');
      const customerEvent = next(customerSocket, 'order.updated');
      await http.patch(`/orders/${order.body.id}/status`).set(bearer(kitchen)).send({ status: 'READY' }).expect(200);
      expect(await waiterEvent).toMatchObject({ orderId: order.body.id, status: 'READY', tableLabel: 'A2' });
      expect(await customerEvent).toMatchObject({ status: 'READY' });

      const board = await http.get('/waiter/board').set(bearer(waiter)).expect(200);
      expect(board.body.readyOrders.map((o: { id: string }) => o.id)).toContain(order.body.id);

      // Kitchen can't mark served; waiter can.
      await http.patch(`/orders/${order.body.id}/status`).set(bearer(kitchen)).send({ status: 'SERVED' }).expect(403);
      await http.patch(`/orders/${order.body.id}/status`).set(bearer(waiter)).send({ status: 'SERVED' }).expect(200);
      // Can't go backwards.
      const back = await http.patch(`/orders/${order.body.id}/status`).set(bearer(owner)).send({ status: 'PREPARING' }).expect(409);
      expect(back.body.code).toBe('INVALID_TRANSITION');
    });

    it('cancelling rules: kitchen can cancel NEW only; cancel reduces the bill', async () => {
      const place = () =>
        http
          .post('/public/session/orders')
          .set(bearer(customerToken))
          .send({ idempotencyKey: randomUUID(), items: [{ menuItemId: fries.id, quantity: 2 }] })
          .expect(201);
      const before = (await http.get('/public/session').set(bearer(customerToken))).body.bill.total;

      const o1 = (await place()).body;
      await http.patch(`/orders/${o1.id}/status`).set(bearer(kitchen)).send({ status: 'CANCELLED', reason: 'Out of oil' }).expect(200);

      const o2 = (await place()).body;
      await http.patch(`/orders/${o2.id}/status`).set(bearer(kitchen)).send({ status: 'PREPARING' }).expect(200);
      await http.patch(`/orders/${o2.id}/status`).set(bearer(kitchen)).send({ status: 'CANCELLED' }).expect(403);
      await http.patch(`/orders/${o2.id}/status`).set(bearer(owner)).send({ status: 'CANCELLED' }).expect(200);

      const after = (await http.get('/public/session').set(bearer(customerToken))).body.bill.total;
      expect(after).toBe(before);
    });

    it('another restaurant cannot touch these orders', async () => {
      const queue = await http.get('/kitchen/orders').set(bearer(owner)).expect(200);
      const any = queue.body[0] ?? (await prisma.order.findFirstOrThrow({ where: { restaurantId } }));
      await http.patch(`/orders/${any.id}/status`).set(bearer(ownerB)).send({ status: 'CANCELLED' }).expect(404);
      const bQueue = await http.get('/kitchen/orders').set(bearer(ownerB)).expect(200);
      expect(bQueue.body).toEqual([]);
      // A customer token from restaurant B can't order into restaurant A's session.
      const joinB = await http.post(`/public/tables/${tableB1.qrToken}/join`).expect(200);
      await http
        .post('/public/session/orders')
        .set(bearer(joinB.body.token))
        .send({ idempotencyKey: randomUUID(), items: [{ menuItemId: fries.id, quantity: 1 }] })
        .expect(400);
    });
  });

  describe('waiter assistance', () => {
    it('waiter can order for a table without a phone (opens the session)', async () => {
      const t = (await http.post('/tables').set(bearer(owner)).send({ label: 'W1' }).expect(201)).body;
      const res = await http
        .post(`/waiter/tables/${t.id}/orders`)
        .set(bearer(waiter))
        .send({ idempotencyKey: randomUUID(), items: [{ menuItemId: fries.id, quantity: 1 }] })
        .expect(201);
      expect(res.body.source).toBe('STAFF');
      const board = await http.get('/waiter/board').set(bearer(waiter)).expect(200);
      const row = board.body.tables.find((x: { id: string }) => x.id === t.id);
      expect(row.status).toBe('OCCUPIED');
      expect(row.session.bill.total).toBe(25000);
      expect(row.session.counts.NEW).toBe(1);
    });

    it('closes an accidental empty session but not one with orders', async () => {
      const t = (await http.post('/tables').set(bearer(owner)).send({ label: 'E1' }).expect(201)).body;
      const join = await http.post(`/public/tables/${t.qrToken}/join`).expect(200);
      await http.post(`/waiter/sessions/${join.body.session.sessionId}/close`).set(bearer(waiter)).expect(200);
      expect((await prisma.diningTable.findUniqueOrThrow({ where: { id: t.id } })).status).toBe('AVAILABLE');
      // The old customer token no longer works for ordering.
      const r = await http
        .post('/public/session/orders')
        .set(bearer(join.body.token))
        .send({ idempotencyKey: randomUUID(), items: [{ menuItemId: fries.id, quantity: 1 }] })
        .expect(409);
      expect(r.body.code).toBe('SESSION_CLOSED');

      const busy = await prisma.tableSession.findFirstOrThrow({ where: { tableId: tableA1.id, status: 'OPEN' } });
      const res = await http.post(`/waiter/sessions/${busy.id}/close`).set(bearer(waiter)).expect(409);
      expect(res.body.code).toBe('SESSION_HAS_ORDERS');
    });

    it('cannot deactivate or delete a table with seated guests / history', async () => {
      expect((await http.patch(`/tables/${tableA1.id}`).set(bearer(owner)).send({ isActive: false }).expect(409)).body.code).toBe('TABLE_IN_USE');
      expect((await http.delete(`/tables/${tableA1.id}`).set(bearer(owner)).expect(409)).body.code).toBe('TABLE_HAS_HISTORY');
    });

    it('cannot delete a menu item that has been ordered', async () => {
      expect((await http.delete(`/menu/items/${fries.id}`).set(bearer(owner)).expect(409)).body.code).toBe('ITEM_HAS_ORDERS');
    });

    it('order numbers are sequential per restaurant', async () => {
      const nums = (await prisma.order.findMany({ where: { restaurantId }, select: { number: true } })).map((o) => o.number).sort((a, b) => a - b);
      expect(new Set(nums).size).toBe(nums.length);
      expect(nums[0]).toBe(1);
    });
  });
});
