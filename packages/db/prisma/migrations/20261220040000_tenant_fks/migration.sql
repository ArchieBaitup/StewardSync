-- Every tenant table cascades from organisation, so deleting an organisation removes all of its data.
-- Remove any orphans first (none exist in production; dev databases may have some).
DELETE FROM "username_policy" WHERE organisation_id NOT IN (SELECT id FROM organisation);
DELETE FROM "source_connection" WHERE organisation_id NOT IN (SELECT id FROM organisation);
DELETE FROM "cloud_connection" WHERE organisation_id NOT IN (SELECT id FROM organisation);
DELETE FROM "person" WHERE organisation_id NOT IN (SELECT id FROM organisation);
DELETE FROM "source_record" WHERE organisation_id NOT IN (SELECT id FROM organisation);
DELETE FROM "cloud_identity" WHERE organisation_id NOT IN (SELECT id FROM organisation);
DELETE FROM "identity_link" WHERE organisation_id NOT IN (SELECT id FROM organisation);
DELETE FROM "source_tag" WHERE organisation_id NOT IN (SELECT id FROM organisation);
DELETE FROM "cloud_group" WHERE organisation_id NOT IN (SELECT id FROM organisation);
DELETE FROM "tag_group_mapping" WHERE organisation_id NOT IN (SELECT id FROM organisation);
DELETE FROM "rule" WHERE organisation_id NOT IN (SELECT id FROM organisation);
DELETE FROM "managed_resource" WHERE organisation_id NOT IN (SELECT id FROM organisation);
DELETE FROM "sync_run" WHERE organisation_id NOT IN (SELECT id FROM organisation);
DELETE FROM "change_item" WHERE organisation_id NOT IN (SELECT id FROM organisation);
DELETE FROM "approval" WHERE organisation_id NOT IN (SELECT id FROM organisation);
DELETE FROM "calendar_sync" WHERE organisation_id NOT IN (SELECT id FROM organisation);
DELETE FROM "support_access_grant" WHERE organisation_id NOT IN (SELECT id FROM organisation);
DELETE FROM "credential_handover" WHERE organisation_id NOT IN (SELECT id FROM organisation);

-- AddForeignKey
ALTER TABLE "username_policy" ADD CONSTRAINT "username_policy_organisation_id_fkey" FOREIGN KEY ("organisation_id") REFERENCES "organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "source_connection" ADD CONSTRAINT "source_connection_organisation_id_fkey" FOREIGN KEY ("organisation_id") REFERENCES "organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cloud_connection" ADD CONSTRAINT "cloud_connection_organisation_id_fkey" FOREIGN KEY ("organisation_id") REFERENCES "organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "person" ADD CONSTRAINT "person_organisation_id_fkey" FOREIGN KEY ("organisation_id") REFERENCES "organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "source_record" ADD CONSTRAINT "source_record_organisation_id_fkey" FOREIGN KEY ("organisation_id") REFERENCES "organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cloud_identity" ADD CONSTRAINT "cloud_identity_organisation_id_fkey" FOREIGN KEY ("organisation_id") REFERENCES "organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "identity_link" ADD CONSTRAINT "identity_link_organisation_id_fkey" FOREIGN KEY ("organisation_id") REFERENCES "organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "source_tag" ADD CONSTRAINT "source_tag_organisation_id_fkey" FOREIGN KEY ("organisation_id") REFERENCES "organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cloud_group" ADD CONSTRAINT "cloud_group_organisation_id_fkey" FOREIGN KEY ("organisation_id") REFERENCES "organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tag_group_mapping" ADD CONSTRAINT "tag_group_mapping_organisation_id_fkey" FOREIGN KEY ("organisation_id") REFERENCES "organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rule" ADD CONSTRAINT "rule_organisation_id_fkey" FOREIGN KEY ("organisation_id") REFERENCES "organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "managed_resource" ADD CONSTRAINT "managed_resource_organisation_id_fkey" FOREIGN KEY ("organisation_id") REFERENCES "organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sync_run" ADD CONSTRAINT "sync_run_organisation_id_fkey" FOREIGN KEY ("organisation_id") REFERENCES "organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "change_item" ADD CONSTRAINT "change_item_organisation_id_fkey" FOREIGN KEY ("organisation_id") REFERENCES "organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval" ADD CONSTRAINT "approval_organisation_id_fkey" FOREIGN KEY ("organisation_id") REFERENCES "organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "calendar_sync" ADD CONSTRAINT "calendar_sync_organisation_id_fkey" FOREIGN KEY ("organisation_id") REFERENCES "organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_access_grant" ADD CONSTRAINT "support_access_grant_organisation_id_fkey" FOREIGN KEY ("organisation_id") REFERENCES "organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "credential_handover" ADD CONSTRAINT "credential_handover_organisation_id_fkey" FOREIGN KEY ("organisation_id") REFERENCES "organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

