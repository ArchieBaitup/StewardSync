/**
 * Development only: create a demo organisation with realistic, fictional
 * data so the portal can be explored without live CharitySuite or Microsoft
 * accounts. Prints a session cookie for a demo administrator.
 *
 *   MIGRATION_DATABASE_URL=... MASTER_KEY=... node dist/cli/seed-demo.js
 */
import { readFileSync } from "node:fs";
import { KeyRing, parseMasterKey } from "@stewardsync/core";
import { createPrismaClient } from "@stewardsync/db";
import { newSessionToken } from "../auth/session";

const FIRST = ["Ann", "Bob", "Cara", "Dev", "Ella", "Femi", "Grace", "Harry", "Isla", "Jon", "Kiran", "Lucy", "Mo", "Nia", "Oscar", "Priya", "Quinn", "Rosa", "Sam", "Tara"];
const LAST = ["Lee", "Ray", "Shah", "Patel", "Jones", "Adeyemi", "Okafor", "Smith", "Brown", "Wilson", "Khan", "Evans", "Hughes", "Price", "Ward", "Hall", "Wood", "Clarke", "Green", "Baker"];

async function main() {
  if (process.env.NODE_ENV === "production") throw new Error("seed-demo is for development only");
  const url = process.env.MIGRATION_DATABASE_URL;
  if (!url) throw new Error("MIGRATION_DATABASE_URL is required");
  const keyRing = new KeyRing(parseMasterKey(process.env.MASTER_KEY ?? (process.env.MASTER_KEY_FILE ? readFileSync(process.env.MASTER_KEY_FILE, "utf8").trim() : undefined)));
  const db = createPrismaClient(url);
  const slug = `demo-${Date.now().toString(36)}`;
  const org = await db.organisation.create({ data: { name: "Demo Kids Club", slug } });
  const dataKeyEnc = keyRing.newDataKey(org.id);
  await db.organisation.update({ where: { id: org.id }, data: { dataKeyEnc } });
  await db.organisationSettings.create({ data: { organisationId: org.id } });
  await db.sourceConnection.create({ data: { organisationId: org.id, kind: "charitysuite", clientId: "demo-client", secretEnc: keyRing.encrypt(org.id, dataKeyEnc, "demo"), writeEnabled: true, health: "ok", lastCheckedAt: new Date(), accountName: "Demo Kids Club", grantedScopes: ["account", "addressbook.read", "users.read", "addressbook.write"] } });
  const cloud = await db.cloudConnection.create({ data: { organisationId: org.id, kind: "m365", tenantRef: "11111111-2222-3333-4444-555555555555", config: { defaultUsageLocation: "GB", initialDomain: "demokids.onmicrosoft.com" }, features: ["photos", "mfa"], health: "ok", lastCheckedAt: new Date() } });
  await db.usernamePolicy.create({ data: { organisationId: org.id, cloudConnectionId: cloud.id, domain: "demokids.org", pattern: "{first}.{last}" } });
  await db.sourceTag.createMany({ data: [
    { organisationId: org.id, externalId: "10", name: "Volunteers", memberIds: Array.from({ length: 14 }, (_, i) => String(i + 1)) },
    { organisationId: org.id, externalId: "11", name: "Team leaders", memberIds: ["1", "2", "3"] },
    { organisationId: org.id, externalId: "20", name: "Adult supporters", memberIds: ["15", "16", "17", "18", "19", "20"] },
    { organisationId: org.id, externalId: "30", name: "DBS checked (smart)", isSmart: true, memberIds: ["1", "2", "3", "4", "5"] },
  ] });
  await db.cloudGroup.createMany({ data: [
    { organisationId: org.id, provider: "m365", externalId: "g-vol", name: "Volunteers", groupType: "security", memberIds: [] },
    { organisationId: org.id, provider: "m365", externalId: "g-lead", name: "Team leaders", groupType: "m365", email: "leaders@demokids.org", memberIds: [] },
    { organisationId: org.id, provider: "m365", externalId: "g-all", name: "All staff (dynamic)", groupType: "security", isDynamic: true, memberIds: [] },
  ] });
  const rule = await db.rule.create({ data: { organisationId: org.id, name: "Volunteer accounts", description: "Everyone tagged Volunteers gets a Microsoft 365 account in the Volunteers group.", priority: 10, conditions: { all: [{ type: "tag", tagId: "10", op: "has" }] }, actions: [{ type: "ensure_account", provider: "m365", createIfMissing: true }, { type: "add_to_group", provider: "m365", groupId: "g-vol" }, { type: "write_back_email", provider: "m365" }] } });
  await db.tagGroupMapping.create({ data: { organisationId: org.id, sourceTagExternalId: "11", provider: "m365", cloudGroupExternalId: "g-lead", direction: "source_to_cloud" } });

  for (let i = 0; i < 20; i++) {
    const first = FIRST[i]!;
    const last = LAST[i]!;
    const p = await db.person.create({ data: { organisationId: org.id, displayName: `${first} ${last}` } });
    const tags = i < 14 ? ["10", ...(i < 3 ? ["11"] : []), ...(i < 5 ? ["30"] : [])] : ["20"];
    await db.sourceRecord.create({ data: { organisationId: org.id, recordType: "contact", externalId: String(i + 1), personId: p.id, firstName: first, lastName: last, email: i < 8 ? `${first.toLowerCase()}.${last.toLowerCase()}@demokids.org` : `${first.toLowerCase()}${i}@example.com`, tagIds: tags } });
    if (i < 8) {
      const ext = `u-${i + 1}`;
      const ci = await db.cloudIdentity.create({ data: { organisationId: org.id, provider: "m365", externalId: ext, personId: p.id, username: `${first.toLowerCase()}.${last.toLowerCase()}@demokids.org`, primaryEmail: `${first.toLowerCase()}.${last.toLowerCase()}@demokids.org`, givenName: first, surname: last, displayName: `${first} ${last}`, createdByUs: i >= 5, groupIds: ["g-vol"], licences: ["sku-business-basic"] } });
      await db.identityLink.create({ data: { organisationId: org.id, personId: p.id, cloudIdentityId: ci.id, method: i >= 5 ? "created" : "email", status: "active", decidedBy: "system", decidedAt: new Date() } });
      await db.managedResource.create({ data: { organisationId: org.id, provider: "m365", kind: "account", subjectRef: ext, targetRef: "account", ownerType: "rule", ownerId: rule.id } });
    }
    if (i === 9) {
      const ci = await db.cloudIdentity.create({ data: { organisationId: org.id, provider: "m365", externalId: "u-shared", username: "jwilson@demokids.org", primaryEmail: "jwilson@demokids.org", displayName: "J Wilson" } });
      await db.identityLink.create({ data: { organisationId: org.id, personId: p.id, cloudIdentityId: ci.id, method: "suggested", status: "suggested", confidence: 70, reason: "Same surname and first initial; the source email is personal" } });
    }
  }
  await db.cloudIdentity.create({ data: { organisationId: org.id, provider: "m365", externalId: "u-admin", username: "admin@demokids.org", primaryEmail: "admin@demokids.org", displayName: "Office admin" } });

  const run = await db.syncRun.create({ data: { organisationId: org.id, kind: "sync", trigger: "schedule", status: "completed", startedAt: new Date(Date.now() - 3600_000), finishedAt: new Date(Date.now() - 3590_000), stats: { eligible: 14, creates: 3, warnings: [] } } });
  const ppl = await db.person.findMany({ where: { organisationId: org.id }, orderBy: { displayName: "asc" } });
  await db.changeItem.createMany({ data: [
    { organisationId: org.id, runId: run.id, seq: 0, op: "create_user", provider: "m365", personId: ppl[5]!.id, target: { username: "femi.adeyemi@demokids.org" }, reason: "Volunteer accounts: Femi Adeyemi is eligible and has no Microsoft 365 account", status: "applied", appliedAt: new Date(), idempotencyKey: "d1" },
    { organisationId: org.id, runId: run.id, seq: 1, op: "add_group_member", provider: "m365", personId: ppl[5]!.id, target: { groupId: "g-vol" }, reason: "Volunteer accounts: add to Volunteers", status: "applied", appliedAt: new Date(), idempotencyKey: "d2" },
    { organisationId: org.id, runId: run.id, seq: 2, op: "write_back_email", provider: "source", personId: ppl[5]!.id, target: { contactId: "6" }, reason: "Volunteer accounts: new organisation address becomes the contact's main email (previous address kept in a note)", status: "failed", error: "Write access to CharitySuite is turned off for this organisation.", idempotencyKey: "d3" },
  ] });
  await db.credentialHandover.create({ data: { organisationId: org.id, personId: ppl[5]!.id, provider: "m365", kind: "initial_password", username: "femi.adeyemi@demokids.org", secretEnc: keyRing.encrypt(org.id, dataKeyEnc, "Demo-Pass-4821!"), expiresAt: new Date(Date.now() + 6 * 86400_000) } });

  const email = process.env.DEMO_ADMIN_EMAIL ?? "demo.admin@example.test";
  const user = await db.portalUser.upsert({ where: { idp_subject: { idp: "dev", subject: `demo:${email}` } }, create: { idp: "dev", subject: `demo:${email}`, email, displayName: "Demo Admin" }, update: {} });
  await db.roleAssignment.create({ data: { organisationId: org.id, portalUserId: user.id, role: "organisation_admin" } });
  const { token, hash } = newSessionToken();
  await db.portalSession.create({ data: { tokenHash: hash, portalUserId: user.id, authTime: new Date(), expiresAt: new Date(Date.now() + 12 * 3600_000) } });
  await db.$disconnect();
  process.stdout.write(JSON.stringify({ organisationId: org.id, cookie: `ss_session=${token}` }) + "\n");
}

main().catch((e: Error) => {
  console.error(e.message);
  process.exit(1);
});
