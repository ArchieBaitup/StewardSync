
-- CreateEnum
CREATE TYPE "SourceKind" AS ENUM ('churchsuite', 'charitysuite');

-- CreateEnum
CREATE TYPE "CloudKind" AS ENUM ('m365', 'google');

-- CreateEnum
CREATE TYPE "ConnectionHealth" AS ENUM ('unknown', 'ok', 'degraded', 'error');

-- CreateEnum
CREATE TYPE "PersonStatus" AS ENUM ('managed', 'unmanaged', 'excluded');

-- CreateEnum
CREATE TYPE "SourceRecordType" AS ENUM ('contact', 'user', 'child');

-- CreateEnum
CREATE TYPE "LinkMethod" AS ENUM ('saved', 'admin', 'email', 'alias', 'attribute', 'suggested', 'created');

-- CreateEnum
CREATE TYPE "LinkStatus" AS ENUM ('active', 'suggested', 'rejected', 'unlinked');

-- CreateEnum
CREATE TYPE "SyncDirection" AS ENUM ('source_to_cloud', 'cloud_to_source', 'bidirectional', 'manual');

-- CreateEnum
CREATE TYPE "RunStatus" AS ENUM ('queued', 'running', 'awaiting_approval', 'completed', 'partial', 'failed', 'cancelled');

-- CreateEnum
CREATE TYPE "ChangeStatus" AS ENUM ('planned', 'held', 'applied', 'failed', 'skipped');

-- AlterTable
ALTER TABLE "organisation" ADD COLUMN     "data_key_enc" TEXT;

-- CreateTable
CREATE TABLE "organisation_settings" (
    "organisation_id" UUID NOT NULL,
    "attribute_authority" JSONB NOT NULL DEFAULT '{}',
    "sync_schedule" TEXT[] DEFAULT ARRAY['0 6 * * *', '0 18 * * *']::TEXT[],
    "mass_change_percent" INTEGER NOT NULL DEFAULT 10,
    "mass_change_absolute" INTEGER NOT NULL DEFAULT 25,
    "offboarding_action" TEXT NOT NULL DEFAULT 'disable',
    "offboarding_grace_days" INTEGER NOT NULL DEFAULT 0,
    "email_write_back" BOOLEAN NOT NULL DEFAULT true,
    "photo_sync" BOOLEAN NOT NULL DEFAULT true,
    "children_enabled" BOOLEAN NOT NULL DEFAULT false,
    "retention" JSONB NOT NULL DEFAULT '{}',
    "notify_emails" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "organisation_settings_pkey" PRIMARY KEY ("organisation_id")
);

-- CreateTable
CREATE TABLE "username_policy" (
    "id" UUID NOT NULL,
    "organisation_id" UUID NOT NULL,
    "cloud_connection_id" UUID NOT NULL,
    "domain" TEXT NOT NULL,
    "pattern" TEXT NOT NULL DEFAULT '{first}.{last}',
    "is_default" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "username_policy_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "source_connection" (
    "id" UUID NOT NULL,
    "organisation_id" UUID NOT NULL,
    "kind" "SourceKind" NOT NULL,
    "client_id" TEXT NOT NULL,
    "secret_enc" TEXT NOT NULL,
    "write_enabled" BOOLEAN NOT NULL DEFAULT false,
    "health" "ConnectionHealth" NOT NULL DEFAULT 'unknown',
    "last_checked_at" TIMESTAMPTZ,
    "last_error" TEXT,
    "granted_scopes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "account_name" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "source_connection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cloud_connection" (
    "id" UUID NOT NULL,
    "organisation_id" UUID NOT NULL,
    "kind" "CloudKind" NOT NULL,
    "tenant_ref" TEXT NOT NULL,
    "config" JSONB NOT NULL DEFAULT '{}',
    "features" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "health" "ConnectionHealth" NOT NULL DEFAULT 'unknown',
    "last_checked_at" TIMESTAMPTZ,
    "last_error" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "cloud_connection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "person" (
    "id" UUID NOT NULL,
    "organisation_id" UUID NOT NULL,
    "display_name" TEXT NOT NULL,
    "status" "PersonStatus" NOT NULL DEFAULT 'managed',
    "status_reason" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "person_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "source_record" (
    "id" UUID NOT NULL,
    "organisation_id" UUID NOT NULL,
    "record_type" "SourceRecordType" NOT NULL,
    "external_id" TEXT NOT NULL,
    "person_id" UUID,
    "first_name" TEXT NOT NULL DEFAULT '',
    "last_name" TEXT NOT NULL DEFAULT '',
    "email" TEXT,
    "mobile" TEXT,
    "tag_ids" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "site_ids" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "status" TEXT,
    "contact_external_id" TEXT,
    "user_type" TEXT,
    "image_url" TEXT,
    "image_uploaded_at" TIMESTAMPTZ,
    "ical_url_enc" TEXT,
    "modified_at" TIMESTAMPTZ,
    "seen_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "missing_since" TIMESTAMPTZ,

    CONSTRAINT "source_record_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cloud_identity" (
    "id" UUID NOT NULL,
    "organisation_id" UUID NOT NULL,
    "provider" "CloudKind" NOT NULL,
    "external_id" TEXT NOT NULL,
    "person_id" UUID,
    "username" TEXT NOT NULL,
    "primary_email" TEXT,
    "aliases" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "given_name" TEXT,
    "surname" TEXT,
    "display_name" TEXT,
    "account_enabled" BOOLEAN NOT NULL DEFAULT true,
    "licences" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "group_ids" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "org_unit_path" TEXT,
    "created_by_us" BOOLEAN NOT NULL DEFAULT false,
    "photo_hash" TEXT,
    "seen_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "missing_since" TIMESTAMPTZ,

    CONSTRAINT "cloud_identity_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "identity_link" (
    "id" UUID NOT NULL,
    "organisation_id" UUID NOT NULL,
    "person_id" UUID NOT NULL,
    "cloud_identity_id" UUID NOT NULL,
    "method" "LinkMethod" NOT NULL,
    "confidence" INTEGER NOT NULL DEFAULT 100,
    "status" "LinkStatus" NOT NULL,
    "reason" TEXT,
    "decided_by" TEXT,
    "decided_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "identity_link_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "source_tag" (
    "id" UUID NOT NULL,
    "organisation_id" UUID NOT NULL,
    "external_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "is_smart" BOOLEAN NOT NULL DEFAULT false,
    "member_ids" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "seen_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "source_tag_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cloud_group" (
    "id" UUID NOT NULL,
    "organisation_id" UUID NOT NULL,
    "provider" "CloudKind" NOT NULL,
    "external_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT,
    "group_type" TEXT NOT NULL,
    "is_dynamic" BOOLEAN NOT NULL DEFAULT false,
    "member_ids" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "created_by_us" BOOLEAN NOT NULL DEFAULT false,
    "seen_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "cloud_group_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tag_group_mapping" (
    "id" UUID NOT NULL,
    "organisation_id" UUID NOT NULL,
    "source_tag_external_id" TEXT NOT NULL,
    "provider" "CloudKind" NOT NULL,
    "cloud_group_external_id" TEXT,
    "direction" "SyncDirection" NOT NULL DEFAULT 'source_to_cloud',
    "create_missing" BOOLEAN NOT NULL DEFAULT false,
    "group_name" TEXT,
    "group_type" TEXT,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tag_group_mapping_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rule" (
    "id" UUID NOT NULL,
    "organisation_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "priority" INTEGER NOT NULL DEFAULT 100,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "conditions" JSONB NOT NULL,
    "actions" JSONB NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updated_by" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "rule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "managed_resource" (
    "id" UUID NOT NULL,
    "organisation_id" UUID NOT NULL,
    "provider" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "subject_ref" TEXT NOT NULL,
    "target_ref" TEXT NOT NULL,
    "owner_type" TEXT NOT NULL,
    "owner_id" TEXT,
    "value" TEXT,
    "applied_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lost_eligibility_at" TIMESTAMPTZ,

    CONSTRAINT "managed_resource_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sync_run" (
    "id" UUID NOT NULL,
    "organisation_id" UUID NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'sync',
    "trigger" TEXT NOT NULL,
    "scope" JSONB NOT NULL DEFAULT '{}',
    "dry_run" BOOLEAN NOT NULL DEFAULT false,
    "status" "RunStatus" NOT NULL DEFAULT 'queued',
    "stats" JSONB NOT NULL DEFAULT '{}',
    "error" TEXT,
    "requested_by" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "started_at" TIMESTAMPTZ,
    "finished_at" TIMESTAMPTZ,

    CONSTRAINT "sync_run_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "change_item" (
    "id" UUID NOT NULL,
    "organisation_id" UUID NOT NULL,
    "run_id" UUID NOT NULL,
    "seq" INTEGER NOT NULL,
    "op" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "person_id" UUID,
    "target" JSONB NOT NULL,
    "reason" TEXT NOT NULL,
    "destructive" BOOLEAN NOT NULL DEFAULT false,
    "status" "ChangeStatus" NOT NULL DEFAULT 'planned',
    "error" TEXT,
    "idempotency_key" TEXT NOT NULL,
    "applied_at" TIMESTAMPTZ,

    CONSTRAINT "change_item_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "approval" (
    "id" UUID NOT NULL,
    "organisation_id" UUID NOT NULL,
    "run_id" UUID,
    "kind" TEXT NOT NULL,
    "summary" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "requested_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decided_by" TEXT,
    "decided_at" TIMESTAMPTZ,

    CONSTRAINT "approval_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "calendar_sync" (
    "id" UUID NOT NULL,
    "organisation_id" UUID NOT NULL,
    "person_id" UUID NOT NULL,
    "provider" "CloudKind" NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "calendar_id" TEXT,
    "last_run_at" TIMESTAMPTZ,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "error" TEXT,
    "event_map" JSONB NOT NULL DEFAULT '{}',

    CONSTRAINT "calendar_sync_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "support_access_grant" (
    "id" UUID NOT NULL,
    "organisation_id" UUID NOT NULL,
    "portal_user_id" UUID NOT NULL,
    "reason" TEXT NOT NULL,
    "granted_by" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ NOT NULL,
    "revoked_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "support_access_grant_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "username_policy_organisation_id_idx" ON "username_policy"("organisation_id");

-- CreateIndex
CREATE UNIQUE INDEX "source_connection_organisation_id_key" ON "source_connection"("organisation_id");

-- CreateIndex
CREATE UNIQUE INDEX "cloud_connection_organisation_id_kind_key" ON "cloud_connection"("organisation_id", "kind");

-- CreateIndex
CREATE INDEX "person_organisation_id_idx" ON "person"("organisation_id");

-- CreateIndex
CREATE INDEX "source_record_organisation_id_person_id_idx" ON "source_record"("organisation_id", "person_id");

-- CreateIndex
CREATE UNIQUE INDEX "source_record_organisation_id_record_type_external_id_key" ON "source_record"("organisation_id", "record_type", "external_id");

-- CreateIndex
CREATE INDEX "cloud_identity_organisation_id_person_id_idx" ON "cloud_identity"("organisation_id", "person_id");

-- CreateIndex
CREATE UNIQUE INDEX "cloud_identity_organisation_id_provider_external_id_key" ON "cloud_identity"("organisation_id", "provider", "external_id");

-- CreateIndex
CREATE INDEX "identity_link_organisation_id_status_idx" ON "identity_link"("organisation_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "identity_link_organisation_id_person_id_cloud_identity_id_key" ON "identity_link"("organisation_id", "person_id", "cloud_identity_id");

-- CreateIndex
CREATE UNIQUE INDEX "source_tag_organisation_id_external_id_key" ON "source_tag"("organisation_id", "external_id");

-- CreateIndex
CREATE UNIQUE INDEX "cloud_group_organisation_id_provider_external_id_key" ON "cloud_group"("organisation_id", "provider", "external_id");

-- CreateIndex
CREATE INDEX "tag_group_mapping_organisation_id_idx" ON "tag_group_mapping"("organisation_id");

-- CreateIndex
CREATE INDEX "rule_organisation_id_idx" ON "rule"("organisation_id");

-- CreateIndex
CREATE UNIQUE INDEX "managed_resource_organisation_id_provider_kind_subject_ref__key" ON "managed_resource"("organisation_id", "provider", "kind", "subject_ref", "target_ref");

-- CreateIndex
CREATE INDEX "sync_run_organisation_id_created_at_idx" ON "sync_run"("organisation_id", "created_at");

-- CreateIndex
CREATE INDEX "change_item_organisation_id_run_id_idx" ON "change_item"("organisation_id", "run_id");

-- CreateIndex
CREATE INDEX "approval_organisation_id_status_idx" ON "approval"("organisation_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "calendar_sync_organisation_id_person_id_provider_key" ON "calendar_sync"("organisation_id", "person_id", "provider");

-- CreateIndex
CREATE INDEX "support_access_grant_organisation_id_idx" ON "support_access_grant"("organisation_id");

-- AddForeignKey
ALTER TABLE "organisation_settings" ADD CONSTRAINT "organisation_settings_organisation_id_fkey" FOREIGN KEY ("organisation_id") REFERENCES "organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "source_record" ADD CONSTRAINT "source_record_person_id_fkey" FOREIGN KEY ("person_id") REFERENCES "person"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cloud_identity" ADD CONSTRAINT "cloud_identity_person_id_fkey" FOREIGN KEY ("person_id") REFERENCES "person"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "change_item" ADD CONSTRAINT "change_item_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "sync_run"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Row-Level Security for every tenant table added in this migration.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'organisation_settings','username_policy','source_connection','cloud_connection',
    'person','source_record','cloud_identity','identity_link','source_tag','cloud_group',
    'tag_group_mapping','rule','managed_resource','sync_run','change_item','approval',
    'calendar_sync','support_access_grant'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY %I ON %I USING (organisation_id = app_current_org()) WITH CHECK (organisation_id = app_current_org())', t || '_tenant', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO stewardsync_app', t);
  END LOOP;
END $$;

-- The scheduler must find organisations due for a sync without reading
-- tenant data: ids and schedules only.
CREATE OR REPLACE FUNCTION active_organisation_schedules()
  RETURNS TABLE (organisation_id uuid, sync_schedule text[])
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
  AS $$
    SELECT o.id, COALESCE(s.sync_schedule, ARRAY['0 6 * * *','0 18 * * *'])
    FROM organisation o LEFT JOIN organisation_settings s ON s.organisation_id = o.id
    WHERE o.status = 'active'
  $$;
REVOKE ALL ON FUNCTION active_organisation_schedules() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION active_organisation_schedules() TO stewardsync_app;

-- Platform console: aggregated operational metrics only, no personal data.
CREATE OR REPLACE FUNCTION platform_overview()
  RETURNS TABLE (organisation_id uuid, name text, slug text, status text, created_at timestamptz,
                 people bigint, cloud_identities bigint, last_run_status text, last_run_at timestamptz,
                 failed_runs_7d bigint, source_health text, pending_approvals bigint)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
  AS $$
    SELECT o.id, o.name, o.slug, o.status::text, o.created_at,
      (SELECT count(*) FROM person p WHERE p.organisation_id = o.id),
      (SELECT count(*) FROM cloud_identity c WHERE c.organisation_id = o.id AND c.missing_since IS NULL),
      (SELECT r.status::text FROM sync_run r WHERE r.organisation_id = o.id ORDER BY r.created_at DESC LIMIT 1),
      (SELECT r.created_at FROM sync_run r WHERE r.organisation_id = o.id ORDER BY r.created_at DESC LIMIT 1),
      (SELECT count(*) FROM sync_run r WHERE r.organisation_id = o.id AND r.status = 'failed' AND r.created_at > now() - interval '7 days'),
      (SELECT sc.health::text FROM source_connection sc WHERE sc.organisation_id = o.id),
      (SELECT count(*) FROM approval a WHERE a.organisation_id = o.id AND a.status = 'pending')
    FROM organisation o
  $$;
REVOKE ALL ON FUNCTION platform_overview() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION platform_overview() TO stewardsync_app;

-- Platform operations on organisations (create / suspend / reactivate),
-- callable by the app role; the API restricts them to platform owners.
CREATE OR REPLACE FUNCTION platform_set_organisation_status(p_org uuid, p_status "OrganisationStatus")
  RETURNS void LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = public
  AS $$ UPDATE organisation SET status = p_status, updated_at = now() WHERE id = p_org $$;
REVOKE ALL ON FUNCTION platform_set_organisation_status(uuid, "OrganisationStatus") FROM PUBLIC;
GRANT EXECUTE ON FUNCTION platform_set_organisation_status(uuid, "OrganisationStatus") TO stewardsync_app;

CREATE OR REPLACE FUNCTION platform_create_organisation(p_name text, p_slug text, p_admin_email text, p_idp text)
  RETURNS uuid LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
  AS $$
DECLARE v_org uuid := gen_random_uuid();
BEGIN
  INSERT INTO organisation (id, name, slug, status, created_at, updated_at) VALUES (v_org, p_name, p_slug, 'active', now(), now());
  INSERT INTO organisation_settings (organisation_id, updated_at) VALUES (v_org, now());
  INSERT INTO portal_invite (id, organisation_id, idp, email, role, created_by, expires_at, created_at)
    VALUES (gen_random_uuid(), v_org, p_idp, lower(p_admin_email), 'organisation_admin', 'platform', now() + interval '7 days', now());
  RETURN v_org;
END $$;
REVOKE ALL ON FUNCTION platform_create_organisation(text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION platform_create_organisation(text, text, text, text) TO stewardsync_app;
