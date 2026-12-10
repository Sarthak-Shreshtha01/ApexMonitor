-- v13: Postgres row-level security on tenant tables (ADR-0002, item 6)
--
-- Defence in depth behind the app-level checks (requireProjectAccess). Authenticated requests
-- run their queries as the non-login role apexmonitor_tenant (SET LOCAL ROLE per transaction)
-- with the caller's identity in transaction-local settings:
--   app.user_id      the signed-in user ('' for API-key requests)
--   app.project_ids  comma-separated projects the caller may access
-- The policies below only show and accept rows of those projects, so a handler that forgets a
-- project filter still cannot read or change another tenant's rows.
--
-- Workers, migrations and unauthenticated paths (login, key validation) keep the connecting
-- role, which owns the tables and is not subject to these policies (no FORCE ROW LEVEL SECURITY).
-- Not covered: MongoDB (raw logs, RUM events) and the user-level tables (users, subscriptions,
-- billing_checkouts).

-- 1. The role. Creating roles needs CREATEROLE (or superuser); on a managed database without it
--    this step is skipped with a notice and the server runs with app-level checks only.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'apexmonitor_tenant') THEN
        CREATE ROLE apexmonitor_tenant NOLOGIN NOSUPERUSER NOBYPASSRLS NOINHERIT;
    END IF;
    -- The connecting role must be able to SET ROLE to it (a superuser always can).
    IF NOT pg_has_role(current_user, 'apexmonitor_tenant', 'MEMBER') THEN
        EXECUTE format('GRANT apexmonitor_tenant TO %I', current_user);
    END IF;
EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'apexmonitor: cannot create or grant role apexmonitor_tenant (%); row-level security stays inactive', SQLERRM;
END
$$;

-- 2. Privileges: the role works on today's tables and on tables later migrations create.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'apexmonitor_tenant') THEN
        GRANT USAGE ON SCHEMA public TO apexmonitor_tenant;
        GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO apexmonitor_tenant;
        GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO apexmonitor_tenant;
        IF to_regclass('schema_migrations') IS NOT NULL THEN
            REVOKE ALL ON schema_migrations FROM apexmonitor_tenant;
        END IF;
        ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO apexmonitor_tenant;
        ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO apexmonitor_tenant;
    END IF;
END
$$;

-- 3. Who is asking. Unset or empty settings mean nobody: no rows.
CREATE OR REPLACE FUNCTION app_project_ids() RETURNS text[]
    LANGUAGE sql STABLE
    AS $$ SELECT string_to_array(NULLIF(current_setting('app.project_ids', true), ''), ',') $$;

CREATE OR REPLACE FUNCTION app_user_id() RETURNS text
    LANGUAGE sql STABLE
    AS $$ SELECT NULLIF(current_setting('app.user_id', true), '') $$;

-- 4. Policies. ENABLE (not FORCE): the owning role (workers) is unaffected.
DO $$
DECLARE
    t text;
BEGIN
    -- Tables whose rows belong to exactly one project.
    FOREACH t IN ARRAY ARRAY['api_keys', 'rum_public_keys', 'hourly_metrics', 'hourly_rum_metrics',
                             'alert_rules', 'alert_events', 'insights', 'outbox'] LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
        EXECUTE format('CREATE POLICY tenant_isolation ON %I
                            USING (project_id = ANY (app_project_ids()))
                            WITH CHECK (project_id = ANY (app_project_ids()))', t);
    END LOOP;
END
$$;

-- Projects: those you belong to, plus those you own (so creating one works before the
-- membership row exists).
ALTER TABLE projects ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON projects;
CREATE POLICY tenant_isolation ON projects
    USING (id = ANY (app_project_ids()) OR owner_user_id = app_user_id())
    WITH CHECK (id = ANY (app_project_ids()) OR owner_user_id = app_user_id());

-- Memberships: of your projects, and your own (so you can list what you belong to).
-- New memberships only in your projects or in projects you own.
ALTER TABLE project_members ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON project_members;
CREATE POLICY tenant_isolation ON project_members
    USING (project_id = ANY (app_project_ids()) OR user_id = app_user_id())
    WITH CHECK (project_id = ANY (app_project_ids())
                OR project_id IN (SELECT id FROM projects WHERE owner_user_id = app_user_id()));

-- Audit log: entries about your projects, and entries about your own actions.
ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON audit_logs;
CREATE POLICY tenant_isolation ON audit_logs
    USING (project_id = ANY (app_project_ids()) OR actor_user_id = app_user_id())
    WITH CHECK (project_id = ANY (app_project_ids()) OR actor_user_id = app_user_id());

-- Views run with their owner's rights by default, which would bypass the policies above.
-- hourly_apdex (over hourly_metrics) must check the caller's rights instead (Postgres 15+).
DO $$
BEGIN
    IF current_setting('server_version_num')::int >= 150000 THEN
        ALTER VIEW hourly_apdex SET (security_invoker = true);
    ELSE
        REVOKE ALL ON hourly_apdex FROM apexmonitor_tenant;
    END IF;
EXCEPTION WHEN undefined_object OR undefined_table THEN
    NULL;
END
$$;
