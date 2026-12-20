-- D12: two-way tag/group sync is switched off. The source always wins.
UPDATE "tag_group_mapping" SET "direction" = 'source_to_cloud' WHERE "direction" = 'bidirectional';
DELETE FROM "managed_resource" WHERE "kind" = 'mapping_pair';
ALTER TABLE "tag_group_mapping" ADD CONSTRAINT "tag_group_mapping_one_way_check" CHECK ("direction" <> 'bidirectional');
