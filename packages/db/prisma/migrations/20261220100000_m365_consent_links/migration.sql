CREATE TABLE "m365_consent_link" (
    "id" UUID NOT NULL,
    "organisation_id" UUID NOT NULL,
    "token_hash" TEXT NOT NULL,
    "note" TEXT,
    "created_by" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ NOT NULL,
    "revoked_at" TIMESTAMPTZ,
    "used_at" TIMESTAMPTZ,
    "used_by" TEXT,
    "tenant_ref" TEXT,
    CONSTRAINT "m365_consent_link_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "m365_consent_link_expiry_check" CHECK ("expires_at" <= "created_at" + INTERVAL '15 days')
);
CREATE UNIQUE INDEX "m365_consent_link_token_hash_key" ON "m365_consent_link"("token_hash");
CREATE INDEX "m365_consent_link_organisation_id_idx" ON "m365_consent_link"("organisation_id");
ALTER TABLE "m365_consent_link" ADD CONSTRAINT "m365_consent_link_organisation_id_fkey"
  FOREIGN KEY ("organisation_id") REFERENCES "organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "m365_consent_link" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "m365_consent_link_tenant" ON "m365_consent_link"
  USING (organisation_id = app_current_org()) WITH CHECK (organisation_id = app_current_org());
GRANT SELECT, INSERT, UPDATE, DELETE ON "m365_consent_link" TO stewardsync_app;

-- One Microsoft tenant can belong to only one organisation, so nobody can
-- attach a tenant that already trusts StewardSync for someone else.
CREATE UNIQUE INDEX "cloud_connection_m365_tenant_key" ON "cloud_connection"("tenant_ref") WHERE "kind" = 'm365';
