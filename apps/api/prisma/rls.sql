-- Row-Level Security for tenant isolation. Idempotent: safe to run on every deploy.
--
-- How it works:
--   * The API connects as the database owner (e.g. Railway's postgres user), which is
--     used for platform/system operations (login lookup, super admin).
--   * Tenant-scoped requests run inside a transaction that does
--       SELECT set_config('app.restaurant_id', '<uuid>', true);
--       SET LOCAL ROLE app_rls;
--     app_rls is not a superuser and not the table owner, so the policies below apply.
--   * Rows of another restaurant are invisible and cannot be written.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_rls') THEN
    CREATE ROLE app_rls NOLOGIN;
  END IF;
END
$$;

DO $$
BEGIN
  -- The connecting user must be able to SET ROLE app_rls (superusers always can).
  IF NOT pg_has_role(current_user, 'app_rls', 'MEMBER') THEN
    EXECUTE format('GRANT app_rls TO %I', current_user);
  END IF;
END
$$;

GRANT USAGE ON SCHEMA public TO app_rls;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_rls;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO app_rls;

-- Tables keyed by restaurant_id.
DO $$
DECLARE
  t text;
  tenant_tables text[] := ARRAY[
    'subscriptions', 'subscription_payments', 'users', 'audit_logs',
    'dining_tables', 'menu_categories', 'menu_items', 'modifier_groups', 'modifiers',
    'table_sessions', 'orders', 'order_items', 'bills', 'payments',
    'loyalty_offers', 'offer_issues', 'reviews', 'expenses', 'push_subscriptions'
  ];
BEGIN
  FOREACH t IN ARRAY tenant_tables LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I TO app_rls
         USING (restaurant_id = NULLIF(current_setting(''app.restaurant_id'', true), '''')::uuid)
         WITH CHECK (restaurant_id = NULLIF(current_setting(''app.restaurant_id'', true), '''')::uuid)',
      t
    );
  END LOOP;
END
$$;

-- The restaurants table is keyed by its own id.
ALTER TABLE restaurants ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON restaurants;
CREATE POLICY tenant_isolation ON restaurants TO app_rls
  USING (id = NULLIF(current_setting('app.restaurant_id', true), '')::uuid)
  WITH CHECK (id = NULLIF(current_setting('app.restaurant_id', true), '')::uuid);

-- refresh_tokens: never accessible from a tenant-scoped transaction.
REVOKE ALL ON refresh_tokens FROM app_rls;

-- ───────────── Integrity constraints Prisma cannot express ─────────────
-- At most one OPEN session per table (protects against two phones scanning at the same moment).
CREATE UNIQUE INDEX IF NOT EXISTS table_sessions_one_open_per_table
  ON table_sessions (table_id) WHERE status = 'OPEN';

-- Sanity checks on money and ratings.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'order_items_quantity_positive') THEN
    ALTER TABLE order_items ADD CONSTRAINT order_items_quantity_positive CHECK (quantity > 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'bills_amounts_non_negative') THEN
    ALTER TABLE bills ADD CONSTRAINT bills_amounts_non_negative CHECK (subtotal >= 0 AND discount >= 0 AND total >= 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'reviews_ratings_range') THEN
    ALTER TABLE reviews ADD CONSTRAINT reviews_ratings_range
      CHECK (food_rating BETWEEN 1 AND 5 AND service_rating BETWEEN 1 AND 5);
  END IF;
END
$$;

-- At most one PENDING payment per bill (no double "pay" requests).
CREATE UNIQUE INDEX IF NOT EXISTS payments_one_pending_per_bill
  ON payments (bill_id) WHERE status = 'PENDING';
