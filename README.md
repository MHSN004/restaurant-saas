# Restaurant SaaS

Multi-tenant QR restaurant ordering platform for Pakistan (PKR): table QR ordering, live kitchen and waiter
screens, cash and digital billing, loyalty offers, reviews, and owner finances.

## Monorepo

| Path | What |
|---|---|
| `apps/api` | NestJS REST API + Prisma (PostgreSQL). Deployed to **Railway**. |
| `apps/web` | Next.js (App Router) + Tailwind. All role UIs. Deployed to **Vercel**. |
| `packages/shared` | Roles, permissions, Zod schemas, money helpers, shared types. |

## Security model

- **Auth:** Argon2id passwords, 15-minute JWT access tokens, 7-day rotating refresh tokens with reuse detection
  (a replayed refresh token revokes the whole session family).
- **RBAC:** `SUPER_ADMIN`, `OWNER`, `MANAGER`, `WAITER`, `KITCHEN` (+ customer table sessions in Phase 2). Global guards:
  rate limit → JWT → role → live account/tenant status (suspension and deactivation apply instantly).
- **Tenant isolation (two layers):**
  1. Every tenant query filters by the signed-in user's `restaurantId`.
  2. Postgres **Row-Level Security** (`apps/api/prisma/rls.sql`): tenant requests run as the restricted `app_rls`
     role with `app.restaurant_id` set, so even a query missing its filter cannot read or write another restaurant.
- **Money** is stored as integer paisa.

## Local development

```bash
pnpm install
cp .env.example apps/api/.env       # fill in values
pnpm --filter @rs/api db:deploy     # schema + RLS
pnpm build
pnpm --filter @rs/api start         # http://localhost:3001
pnpm --filter @rs/web dev           # http://localhost:3000
```

## Tests

`pnpm --filter @rs/api test` runs end-to-end tests against a real Postgres (auth, RBAC, RLS isolation, token
rotation, suspension, subscription approvals). CI runs build, typecheck and tests on every push.

## Roadmap

1. ✅ Foundation: auth, RBAC, tenant isolation, super admin, staff, manual subscription approvals
2. Menu, branding, tables/QR, customer ordering, real-time kitchen and waiter screens
3. Billing (cash + pluggable digital payments), loyalty offers, reviews
4. Manager and owner dashboards, expenses, net profit
5. End-to-end test pass, hardening, production deployment
