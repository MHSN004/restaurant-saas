import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import { addMonths } from '../src/admin/admin.service';
import { bearer, createTestApp, login, resetDatabase } from './helpers';

const ADMIN = { email: 'admin@platform.test', password: 'SuperSecret123!' };
const OWNER_A = { name: 'Ali Owner', email: 'owner@alpha.test', password: 'OwnerPass123' };
const OWNER_B = { name: 'Bina Owner', email: 'owner@bravo.test', password: 'OwnerPass456' };

describe('Phase 1 — platform foundation (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let http: ReturnType<typeof request>;
  let adminToken: string;
  let restaurantA: { id: string };
  let restaurantB: { id: string };
  let ownerA: { accessToken: string; refreshToken: string; user: { id: string } };
  let ownerB: { accessToken: string; refreshToken: string; user: { id: string } };

  beforeAll(async () => {
    await resetDatabase();
    app = await createTestApp();
    prisma = app.get(PrismaService);
    http = request(app.getHttpServer());
  });

  afterAll(async () => {
    await app?.close();
  });

  describe('health & auth basics', () => {
    it('GET /health is public and reports ok', async () => {
      const res = await http.get('/health').expect(200);
      expect(res.body.status).toBe('ok');
    });

    it('bootstraps the super admin and lets them sign in', async () => {
      const res = await login(app, ADMIN.email, ADMIN.password);
      expect(res.user).toMatchObject({ role: 'SUPER_ADMIN', restaurantId: null });
      adminToken = res.accessToken;
    });

    it('rejects a wrong password and an unknown email with the same message', async () => {
      const a = await http.post('/auth/login').send({ email: ADMIN.email, password: 'nope-nope' }).expect(401);
      const b = await http.post('/auth/login').send({ email: 'ghost@x.test', password: 'nope-nope' }).expect(401);
      expect(a.body.code).toBe('INVALID_CREDENTIALS');
      expect(b.body.message).toBe(a.body.message);
    });

    it('validates input and returns a clean error body', async () => {
      const res = await http.post('/auth/login').send({ email: 'not-an-email', password: '' }).expect(400);
      expect(res.body).toMatchObject({ statusCode: 400, code: 'VALIDATION_FAILED' });
      expect(typeof res.body.message).toBe('string');
    });

    it('requires a token on protected routes', async () => {
      const res = await http.get('/auth/me').expect(401);
      expect(res.body.code).toBe('NO_TOKEN');
      await http.get('/auth/me').set(bearer('garbage.token.value')).expect(401);
    });
  });

  describe('super admin: tenant onboarding', () => {
    it('creates restaurants with an owner and a trial subscription', async () => {
      const a = await http
        .post('/admin/restaurants')
        .set(bearer(adminToken))
        .send({ name: 'Alpha Grill', slug: 'alpha-grill', owner: OWNER_A })
        .expect(201);
      expect(a.body).toMatchObject({ slug: 'alpha-grill', status: 'ACTIVE', currency: 'PKR' });
      expect(a.body.subscription).toMatchObject({ status: 'TRIAL', plan: 'STARTER' });
      restaurantA = a.body;

      const b = await http
        .post('/admin/restaurants')
        .set(bearer(adminToken))
        .send({ name: 'Bravo Bistro', slug: 'bravo-bistro', plan: 'GROWTH', owner: OWNER_B })
        .expect(201);
      restaurantB = b.body;
    });

    it('rejects duplicate slugs and emails', async () => {
      const dupSlug = await http
        .post('/admin/restaurants')
        .set(bearer(adminToken))
        .send({ name: 'Alpha 2', slug: 'alpha-grill', owner: { ...OWNER_A, email: 'x@y.test' } })
        .expect(409);
      expect(dupSlug.body.code).toBe('SLUG_TAKEN');
      const dupEmail = await http
        .post('/admin/restaurants')
        .set(bearer(adminToken))
        .send({ name: 'Charlie', slug: 'charlie', owner: OWNER_A })
        .expect(409);
      expect(dupEmail.body.code).toBe('EMAIL_TAKEN');
    });

    it('rejects an invalid slug', async () => {
      await http
        .post('/admin/restaurants')
        .set(bearer(adminToken))
        .send({ name: 'Bad', slug: 'Bad Slug!', owner: { ...OWNER_A, email: 'bad@y.test' } })
        .expect(400);
    });

    it('lists, searches and shows platform stats', async () => {
      const list = await http.get('/admin/restaurants').set(bearer(adminToken)).expect(200);
      expect(list.body).toHaveLength(2);
      const search = await http.get('/admin/restaurants?search=bravo').set(bearer(adminToken)).expect(200);
      expect(search.body.map((r: { slug: string }) => r.slug)).toEqual(['bravo-bistro']);
      const stats = await http.get('/admin/stats').set(bearer(adminToken)).expect(200);
      expect(stats.body.restaurants).toMatchObject({ active: 2, total: 2 });
    });
  });

  describe('RBAC', () => {
    beforeAll(async () => {
      ownerA = await login(app, OWNER_A.email, OWNER_A.password);
      ownerB = await login(app, OWNER_B.email, OWNER_B.password);
    });

    it('blocks restaurant owners from super admin routes', async () => {
      const res = await http.get('/admin/restaurants').set(bearer(ownerA.accessToken)).expect(403);
      expect(res.body.code).toBe('FORBIDDEN');
    });

    it('blocks the super admin from tenant routes (no restaurant)', async () => {
      await http.get('/restaurant').set(bearer(adminToken)).expect(403);
    });

    it('lets owners read their own restaurant', async () => {
      const res = await http.get('/restaurant').set(bearer(ownerA.accessToken)).expect(200);
      expect(res.body).toMatchObject({ id: restaurantA.id, name: 'Alpha Grill' });
    });

    it('enforces the staff hierarchy (manager cannot add managers)', async () => {
      await http
        .post('/staff')
        .set(bearer(ownerA.accessToken))
        .send({ name: 'Maha Manager', email: 'manager@alpha.test', password: 'Manager123', role: 'MANAGER' })
        .expect(201);
      await http
        .post('/staff')
        .set(bearer(ownerA.accessToken))
        .send({ name: 'Wasim Waiter', email: 'waiter@alpha.test', password: 'Waiter1234', role: 'WAITER' })
        .expect(201);

      const manager = await login(app, 'manager@alpha.test', 'Manager123');
      await http
        .post('/staff')
        .set(bearer(manager.accessToken))
        .send({ name: 'Another Mgr', email: 'mgr2@alpha.test', password: 'Manager123', role: 'MANAGER' })
        .expect(403);
      await http
        .post('/staff')
        .set(bearer(manager.accessToken))
        .send({ name: 'Kamran Kitchen', email: 'kitchen@alpha.test', password: 'Kitchen123', role: 'KITCHEN' })
        .expect(201);

      const waiter = await login(app, 'waiter@alpha.test', 'Waiter1234');
      await http.get('/staff').set(bearer(waiter.accessToken)).expect(403);
      await http.get('/restaurant').set(bearer(waiter.accessToken)).expect(200);
      await http.patch('/restaurant/branding').set(bearer(waiter.accessToken)).send({ name: 'Hacked' }).expect(403);
    });

    it('rejects a staff email that already exists anywhere on the platform', async () => {
      const res = await http
        .post('/staff')
        .set(bearer(ownerB.accessToken))
        .send({ name: 'Dup', email: 'waiter@alpha.test', password: 'Waiter1234', role: 'WAITER' })
        .expect(409);
      expect(res.body.code).toBe('EMAIL_TAKEN');
    });

    it('lets owners/managers update branding', async () => {
      const res = await http
        .patch('/restaurant/branding')
        .set(bearer(ownerA.accessToken))
        .send({ primaryColor: '#112233', accentColor: '#FFAA00' })
        .expect(200);
      expect(res.body).toMatchObject({ primaryColor: '#112233', accentColor: '#FFAA00' });
      await http.patch('/restaurant/branding').set(bearer(ownerA.accessToken)).send({ primaryColor: 'red' }).expect(400);
      await http.patch('/restaurant/branding').set(bearer(ownerA.accessToken)).send({}).expect(400);
    });
  });

  describe('multi-tenant isolation', () => {
    it('owner B cannot see or modify restaurant A staff through the API', async () => {
      const list = await http.get('/staff').set(bearer(ownerB.accessToken)).expect(200);
      const emails = list.body.map((u: { email: string }) => u.email);
      expect(emails).toEqual([OWNER_B.email]);

      const waiterA = await prisma.user.findUniqueOrThrow({ where: { email: 'waiter@alpha.test' } });
      await http
        .patch(`/staff/${waiterA.id}`)
        .set(bearer(ownerB.accessToken))
        .send({ isActive: false })
        .expect(404);
      const still = await prisma.user.findUniqueOrThrow({ where: { id: waiterA.id } });
      expect(still.isActive).toBe(true);
    });

    it('Postgres RLS hides other tenants even when the app forgets to filter', async () => {
      const db = prisma.tenant(restaurantA.id);
      const users = await db.user.findMany(); // deliberately no where clause
      expect(users.length).toBeGreaterThan(0);
      expect(users.every((u) => u.restaurantId === restaurantA.id)).toBe(true);

      const otherOwner = await db.user.findUnique({ where: { id: ownerB.user.id } });
      expect(otherOwner).toBeNull();

      const restaurants = await db.restaurant.findMany();
      expect(restaurants.map((r) => r.id)).toEqual([restaurantA.id]);
    });

    it('Postgres RLS blocks writing rows into another tenant', async () => {
      const db = prisma.tenant(restaurantA.id);
      await expect(
        db.expense.create({
          data: { restaurantId: restaurantB.id, category: 'Rent', amount: 100, spentOn: new Date() },
        }),
      ).rejects.toThrow();
      const updated = await db.user.updateMany({ where: { id: ownerB.user.id }, data: { name: 'pwned' } });
      expect(updated.count).toBe(0);
    });

    it('the tenant client refuses a malformed tenant id', () => {
      expect(() => prisma.tenant("x'; DROP TABLE users; --")).toThrow('Invalid tenant id');
    });
  });

  describe('refresh token rotation', () => {
    it('rotates tokens and detects reuse of an old refresh token', async () => {
      const session = await login(app, OWNER_A.email, OWNER_A.password);
      const r1 = await http.post('/auth/refresh').send({ refreshToken: session.refreshToken }).expect(200);
      expect(r1.body.refreshToken).not.toBe(session.refreshToken);
      await http.get('/auth/me').set(bearer(r1.body.accessToken)).expect(200);

      // Re-using the original (already rotated) token revokes the whole family.
      await http.post('/auth/refresh').send({ refreshToken: session.refreshToken }).expect(401);
      await http.post('/auth/refresh').send({ refreshToken: r1.body.refreshToken }).expect(401);
    });

    it('logout revokes the session', async () => {
      const session = await login(app, OWNER_A.email, OWNER_A.password);
      await http.post('/auth/logout').send({ refreshToken: session.refreshToken }).expect(204);
      await http.post('/auth/refresh').send({ refreshToken: session.refreshToken }).expect(401);
    });

    it('rejects an unknown refresh token', async () => {
      await http.post('/auth/refresh').send({ refreshToken: 'x'.repeat(64) }).expect(401);
    });
  });

  describe('suspension and deactivation take effect immediately', () => {
    it('suspending a restaurant blocks existing tokens, refresh and new logins', async () => {
      const session = await login(app, OWNER_B.email, OWNER_B.password);
      await http
        .patch(`/admin/restaurants/${restaurantB.id}/status`)
        .set(bearer(adminToken))
        .send({ status: 'SUSPENDED', reason: 'Unpaid' })
        .expect(200);

      const blocked = await http.get('/restaurant').set(bearer(session.accessToken)).expect(403);
      expect(blocked.body.code).toBe('RESTAURANT_SUSPENDED');
      await http.post('/auth/refresh').send({ refreshToken: session.refreshToken }).expect(401);
      const loginRes = await http.post('/auth/login').send({ email: OWNER_B.email, password: OWNER_B.password });
      expect(loginRes.status).toBe(403);
      expect(loginRes.body.code).toBe('RESTAURANT_SUSPENDED');

      await http
        .patch(`/admin/restaurants/${restaurantB.id}/status`)
        .set(bearer(adminToken))
        .send({ status: 'ACTIVE' })
        .expect(200);
      ownerB = await login(app, OWNER_B.email, OWNER_B.password);
    });

    it('deactivating a staff member blocks their existing token', async () => {
      const waiter = await login(app, 'waiter@alpha.test', 'Waiter1234');
      const waiterRow = await prisma.user.findUniqueOrThrow({ where: { email: 'waiter@alpha.test' } });
      await http.patch(`/staff/${waiterRow.id}`).set(bearer(ownerA.accessToken)).send({ isActive: false }).expect(200);
      const res = await http.get('/restaurant').set(bearer(waiter.accessToken)).expect(401);
      expect(res.body.code).toBe('ACCOUNT_DISABLED');
      await http.post('/auth/refresh').send({ refreshToken: waiter.refreshToken }).expect(401);
    });

    it('owners cannot deactivate themselves or be changed by staff endpoints', async () => {
      await http.patch(`/staff/${ownerA.user.id}`).set(bearer(ownerA.accessToken)).send({ isActive: false }).expect(403);
    });
  });

  describe('manual subscription payments', () => {
    let paymentId: string;

    it('owner submits a payment; duplicates and non-owners are rejected', async () => {
      const res = await http
        .post('/subscription/payments')
        .set(bearer(ownerA.accessToken))
        .send({ plan: 'GROWTH', months: 3, amountRupees: 15000, method: 'JAZZCASH', reference: 'TXN-1001' })
        .expect(201);
      expect(res.body).toMatchObject({ status: 'PENDING', amount: 1_500_000, months: 3 });
      paymentId = res.body.id;

      const dup = await http
        .post('/subscription/payments')
        .set(bearer(ownerA.accessToken))
        .send({ plan: 'GROWTH', months: 3, amountRupees: 15000, method: 'JAZZCASH', reference: 'TXN-1001' })
        .expect(409);
      expect(dup.body.code).toBe('DUPLICATE_REFERENCE');

      const manager = await login(app, 'manager@alpha.test', 'Manager123');
      await http
        .post('/subscription/payments')
        .set(bearer(manager.accessToken))
        .send({ plan: 'GROWTH', months: 1, amountRupees: 5000, method: 'CASH', reference: 'TXN-2' })
        .expect(403);
    });

    it('owner B cannot see owner A payments', async () => {
      const res = await http.get('/subscription').set(bearer(ownerB.accessToken)).expect(200);
      expect(res.body.payments).toHaveLength(0);
    });

    it('super admin approves once; the subscription becomes active for 3 months', async () => {
      const pending = await http.get('/admin/subscription-payments?status=PENDING').set(bearer(adminToken)).expect(200);
      expect(pending.body.map((p: { id: string }) => p.id)).toContain(paymentId);

      const res = await http
        .post(`/admin/subscription-payments/${paymentId}/review`)
        .set(bearer(adminToken))
        .send({ decision: 'APPROVE', note: 'Verified in JazzCash' })
        .expect(201);
      expect(res.body.status).toBe('APPROVED');
      expect(res.body.restaurant.subscription).toMatchObject({ status: 'ACTIVE', plan: 'GROWTH' });

      const end = new Date(res.body.restaurant.subscription.currentPeriodEnd).getTime();
      const expected = addMonths(new Date(), 3).getTime();
      expect(Math.abs(end - expected)).toBeLessThan(60_000);

      const again = await http
        .post(`/admin/subscription-payments/${paymentId}/review`)
        .set(bearer(adminToken))
        .send({ decision: 'REJECT' })
        .expect(409);
      expect(again.body.code).toBe('ALREADY_REVIEWED');
    });

    it('rejects review of a non-existent payment and bad ids', async () => {
      await http
        .post('/admin/subscription-payments/00000000-0000-4000-8000-000000000000/review')
        .set(bearer(adminToken))
        .send({ decision: 'APPROVE' })
        .expect(404);
      await http.post('/admin/subscription-payments/not-a-uuid/review').set(bearer(adminToken)).send({ decision: 'APPROVE' }).expect(400);
    });
  });

  describe('audit trail', () => {
    it('records key actions', async () => {
      const actions = (await prisma.auditLog.findMany({ select: { action: true } })).map((a) => a.action);
      expect(actions).toEqual(
        expect.arrayContaining([
          'restaurant.created',
          'restaurant.suspended',
          'staff.created',
          'auth.refresh_reuse_detected',
          'subscription.payment_approved',
        ]),
      );
    });
  });
});

describe('addMonths', () => {
  it('clamps month-end overflow', () => {
    expect(addMonths(new Date('2026-01-31T00:00:00Z'), 1).toISOString()).toBe('2026-02-28T00:00:00.000Z');
    expect(addMonths(new Date('2026-03-15T10:00:00Z'), 12).toISOString()).toBe('2027-03-15T10:00:00.000Z');
  });
});
