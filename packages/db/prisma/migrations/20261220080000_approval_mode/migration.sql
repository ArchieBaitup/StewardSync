-- Per-change approval. On by default: every planned change waits for an
-- administrator until the organisation switches to automatic.
ALTER TABLE "organisation_settings" ADD COLUMN "approval_mode" TEXT NOT NULL DEFAULT 'every_change';
ALTER TABLE "organisation_settings" ADD CONSTRAINT "organisation_settings_approval_mode_check" CHECK ("approval_mode" IN ('every_change', 'automatic'));
