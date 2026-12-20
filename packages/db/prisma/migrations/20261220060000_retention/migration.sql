-- Retention and offboarding.
--
-- audit_event stays append-only for the application role. Two narrow,
-- owner-run SECURITY DEFINER functions may delete from it:
--   purge_audit_before(): retention purge of one organisation's old events
--   platform_delete_organisation(): full deletion when a customer leaves
-- The trigger allows a DELETE only when the current user is the table owner
-- AND the transaction set app.audit_purge, so the app role (which can set any
-- custom setting) still can't delete, and an owner must opt in explicitly.

CREATE OR REPLACE FUNCTION audit_event_immutable() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE'
     AND current_setting('app.audit_purge', true) = 'on'
     AND current_user = (SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid = TG_RELID) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'audit_event is append-only';
END $$;

CREATE OR REPLACE FUNCTION purge_audit_before(p_org uuid, p_before timestamptz) RETURNS bigint
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE n bigint;
BEGIN
  IF p_before > now() - interval '90 days' THEN
    RAISE EXCEPTION 'audit events younger than 90 days cannot be purged';
  END IF;
  PERFORM set_config('app.audit_purge', 'on', true);
  DELETE FROM audit_event WHERE organisation_id = p_org AND "at" < p_before;
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM set_config('app.audit_purge', 'off', true);
  IF n > 0 THEN
    INSERT INTO audit_event (organisation_id, actor_type, actor_id, action, result, target_type, target_id, detail)
    VALUES (p_org, 'system', 'retention', 'audit.purge', 'success', 'organisation', p_org::text,
            jsonb_build_object('deleted', n, 'before', p_before));
  END IF;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION purge_audit_before(uuid, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION purge_audit_before(uuid, timestamptz) TO stewardsync_app;

-- Offboarding: permanently delete an organisation and everything it owns
-- (every tenant table cascades from organisation). Only a suspended
-- organisation can be deleted, and the slug must be repeated as confirmation.
-- Not granted to the application role: run it with the owner connection via
-- the delete-organisation CLI.
CREATE OR REPLACE FUNCTION platform_delete_organisation(p_org uuid, p_confirm_slug text) RETURNS text
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE o record;
BEGIN
  SELECT id, slug, status INTO o FROM organisation WHERE id = p_org FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'organisation not found'; END IF;
  IF o.slug <> p_confirm_slug THEN RAISE EXCEPTION 'confirmation slug does not match'; END IF;
  IF o.status <> 'suspended' THEN RAISE EXCEPTION 'suspend the organisation before deleting it'; END IF;
  PERFORM set_config('app.audit_purge', 'on', true);
  DELETE FROM organisation WHERE id = p_org;
  PERFORM set_config('app.audit_purge', 'off', true);
  RETURN o.slug;
END $$;
REVOKE ALL ON FUNCTION platform_delete_organisation(uuid, text) FROM PUBLIC;
