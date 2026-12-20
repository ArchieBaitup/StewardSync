CREATE TABLE "organisation_branding" (
    "organisation_id" UUID NOT NULL,
    "display_name" TEXT,
    "accent_color" TEXT,
    "logo" BYTEA,
    "logo_mime" TEXT,
    "logo_hash" TEXT,
    "updated_at" TIMESTAMPTZ NOT NULL,
    CONSTRAINT "organisation_branding_pkey" PRIMARY KEY ("organisation_id"),
    CONSTRAINT "organisation_branding_accent_check" CHECK ("accent_color" IS NULL OR "accent_color" ~ '^#[0-9a-f]{6}$'),
    CONSTRAINT "organisation_branding_logo_size" CHECK ("logo" IS NULL OR octet_length("logo") <= 262144),
    CONSTRAINT "organisation_branding_logo_mime" CHECK ("logo_mime" IS NULL OR "logo_mime" IN ('image/png','image/jpeg','image/webp'))
);
ALTER TABLE "organisation_branding" ADD CONSTRAINT "organisation_branding_organisation_id_fkey"
  FOREIGN KEY ("organisation_id") REFERENCES "organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "organisation_branding" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "organisation_branding_tenant" ON "organisation_branding"
  USING (organisation_id = app_current_org()) WITH CHECK (organisation_id = app_current_org());
GRANT SELECT, INSERT, UPDATE, DELETE ON "organisation_branding" TO stewardsync_app;
