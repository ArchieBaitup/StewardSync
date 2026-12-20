-- Support access: find platform staff by email, and list the organisations
-- a staff member currently has a grant for. Both return ids only.
CREATE OR REPLACE FUNCTION platform_staff_by_email(p_email text)
  RETURNS TABLE (id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
  AS $$
    SELECT u.id FROM portal_user u WHERE u.is_platform_owner AND NOT u.disabled AND lower(u.email) = lower(p_email)
  $$;
REVOKE ALL ON FUNCTION platform_staff_by_email(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION platform_staff_by_email(text) TO stewardsync_app;

CREATE OR REPLACE FUNCTION support_grants_for_user(p_user uuid)
  RETURNS TABLE (organisation_id uuid, organisation_name text, organisation_slug text, expires_at timestamptz)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
  AS $$
    SELECT o.id, o.name, o.slug, max(g.expires_at)
    FROM support_access_grant g JOIN organisation o ON o.id = g.organisation_id
    WHERE g.portal_user_id = p_user AND g.revoked_at IS NULL AND g.expires_at > now()
    GROUP BY o.id, o.name, o.slug
  $$;
REVOKE ALL ON FUNCTION support_grants_for_user(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION support_grants_for_user(uuid) TO stewardsync_app;
