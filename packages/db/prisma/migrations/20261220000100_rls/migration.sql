-- Tenant isolation with Row-Level Security. See ARCHITECTURE.md section 2.
--
-- The application connects as stewardsync_app (created by
-- infra/postgres/init/01-roles.sh). It is not the table owner and has no
-- BYPASSRLS, so every query on a tenant table is filtered by the
-- organisation set for the current transaction:
--     SELECT set_config('app.org_id', '<uuid>', true);
-- With no organisation set, tenant tables return no rows and reject writes.

CREATE OR REPLACE FUNCTION app_current_org() RETURNS uuid
  LANGUAGE sql STABLE
  AS $$ SELECT NULLIF(current_setting('app.org_id', true), '')::uuid $$;

-- organisation: a tenant can see and update only itself. Creating and
-- deleting organisations is a platform operation (separate role, later phase).
ALTER TABLE "organisation" ENABLE ROW LEVEL SECURITY;
CREATE POLICY organisation_tenant ON "organisation"
  USING (id = app_current_org())
  WITH CHECK (id = app_current_org());
GRANT SELECT, UPDATE ON "organisation" TO stewardsync_app;

-- role_assignment
ALTER TABLE "role_assignment" ENABLE ROW LEVEL SECURITY;
CREATE POLICY role_assignment_tenant ON "role_assignment"
  USING (organisation_id = app_current_org())
  WITH CHECK (organisation_id = app_current_org());
GRANT SELECT, INSERT, UPDATE, DELETE ON "role_assignment" TO stewardsync_app;

-- audit_event: tenant-scoped and append-only.
ALTER TABLE "audit_event" ENABLE ROW LEVEL SECURITY;
CREATE POLICY audit_event_tenant ON "audit_event"
  USING (organisation_id = app_current_org())
  WITH CHECK (organisation_id = app_current_org());
GRANT SELECT, INSERT ON "audit_event" TO stewardsync_app;
GRANT USAGE ON SEQUENCE "audit_event_id_seq" TO stewardsync_app;

CREATE OR REPLACE FUNCTION audit_event_immutable() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_event is append-only';
END $$;
CREATE TRIGGER audit_event_no_update BEFORE UPDATE OR DELETE ON "audit_event"
  FOR EACH ROW EXECUTE FUNCTION audit_event_immutable();

-- Global tables (identity of portal users, sessions). No personal data
-- about customers' people lives here.
GRANT SELECT, INSERT, UPDATE ON "portal_user" TO stewardsync_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "portal_session" TO stewardsync_app;

-- After login the API needs the organisations a user belongs to, which is a
-- cross-tenant read. This narrow SECURITY DEFINER function returns only
-- that list, for one user.
CREATE OR REPLACE FUNCTION memberships_for_user(p_user uuid)
  RETURNS TABLE (organisation_id uuid, organisation_name text, organisation_slug text, role "Role")
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
  AS $$
    SELECT o.id, o.name, o.slug, ra.role
    FROM role_assignment ra JOIN organisation o ON o.id = ra.organisation_id
    WHERE ra.portal_user_id = p_user AND o.status <> 'suspended'
  $$;
REVOKE ALL ON FUNCTION memberships_for_user(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION memberships_for_user(uuid) TO stewardsync_app;
