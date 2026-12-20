
-- CreateTable
CREATE TABLE "portal_invite" (
    "id" UUID NOT NULL,
    "organisation_id" UUID NOT NULL,
    "idp" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "role" "Role" NOT NULL,
    "created_by" TEXT,
    "expires_at" TIMESTAMPTZ NOT NULL,
    "accepted_at" TIMESTAMPTZ,
    "accepted_by" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "portal_invite_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "portal_invite_idp_email_idx" ON "portal_invite"("idp", "email");

-- AddForeignKey
ALTER TABLE "portal_invite" ADD CONSTRAINT "portal_invite_organisation_id_fkey" FOREIGN KEY ("organisation_id") REFERENCES "organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Invites are tenant data: organisation admins manage their own.
ALTER TABLE "portal_invite" ENABLE ROW LEVEL SECURITY;
CREATE POLICY portal_invite_tenant ON "portal_invite"
  USING (organisation_id = app_current_org())
  WITH CHECK (organisation_id = app_current_org());
GRANT SELECT, INSERT, UPDATE, DELETE ON "portal_invite" TO stewardsync_app;

-- At sign-in the organisation is not yet known, so claiming an invite is a
-- cross-tenant step. This function atomically claims every valid invite for
-- one identity provider + email, grants the roles, and returns the
-- organisations joined. Nothing else crosses tenants.
CREATE OR REPLACE FUNCTION claim_invites(p_idp text, p_email text, p_user uuid)
  RETURNS TABLE (organisation_id uuid, role "Role")
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = public
  AS $$
  WITH claimed AS (
    UPDATE portal_invite i
       SET accepted_at = now(), accepted_by = p_user
     WHERE i.idp = p_idp
       AND i.email = lower(p_email)
       AND i.accepted_at IS NULL
       AND i.expires_at > now()
    RETURNING i.organisation_id, i.role
  ), granted AS (
    INSERT INTO role_assignment (id, organisation_id, portal_user_id, role)
    SELECT gen_random_uuid(), c.organisation_id, p_user, c.role FROM claimed c
    ON CONFLICT (organisation_id, portal_user_id, role) DO NOTHING
  )
  SELECT c.organisation_id, c.role FROM claimed c
  $$;
REVOKE ALL ON FUNCTION claim_invites(text, text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION claim_invites(text, text, uuid) TO stewardsync_app;
