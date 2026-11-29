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
    'loyalty_offers', 'offer_issues', 'reviews', 'expenses'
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
