
-- CreateTable
CREATE TABLE "credential_handover" (
    "id" UUID NOT NULL,
    "organisation_id" UUID NOT NULL,
    "person_id" UUID,
    "provider" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "username" TEXT NOT NULL,
    "secret_enc" TEXT,
    "expires_at" TIMESTAMPTZ NOT NULL,
    "revealed_at" TIMESTAMPTZ,
    "revealed_by" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "credential_handover_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "credential_handover_organisation_id_idx" ON "credential_handover"("organisation_id");


ALTER TABLE "credential_handover" ENABLE ROW LEVEL SECURITY;
CREATE POLICY credential_handover_tenant ON "credential_handover"
  USING (organisation_id = app_current_org()) WITH CHECK (organisation_id = app_current_org());
GRANT SELECT, INSERT, UPDATE, DELETE ON "credential_handover" TO stewardsync_app;
