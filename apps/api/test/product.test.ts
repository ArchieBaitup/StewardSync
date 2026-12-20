import type { INestApplication } from "@nestjs/common";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { KeyRing } from "@stewardsync/core";
import type { PrismaClient } from "@stewardsync/db";
import { Queues, redisConnection } from "@stewardsync/runtime";
import { TEST_MASTER_KEY, WEB_ORIGIN, makeOrg, makeUser, ownerDb, resetDb, startApp } from "./helpers";

const REDIS_URL = process.env.TEST_REDIS_URL ?? "redis://localhost:6379";

describe("product API", () => {
  let owner: PrismaClient;
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let queues: Queues;
  let org: { id: string };
  let admin: { cookie: string; user: { id: string } };
  let helpdesk: { cookie: string; user: { id: string } };
  let auditor: { cookie: string; user: { id: string } };
  let personId: string;
  let identityId: string;

  const as = (u: { cookie: string }) => ({
    get: (p: string) => http.get(`/api/orgs/${org.id}${p}`).set("Cookie", u.cookie),
    post: (p: string, body: object = {}) => http.post(`/api/orgs/${org.id}${p}`).set("Cookie", u.cookie).set("Origin", WEB_ORIGIN).send(body),
    patch: (p: string, body: object) => http.patch(`/api/orgs/${org.id}${p}`).set("Cookie", u.cookie).set("Origin", WEB_ORIGIN).send(body),
    put: (p: string, body: object) => http.put(`/api/orgs/${org.id}${p}`).set("Cookie", u.cookie).set("Origin", WEB_ORIGIN).send(body),
  });

  beforeAll(async () => {
    owner = ownerDb();
    app = await startApp();
    http = request(app.getHttpServer());
    queues = new Queues(redisConnection(REDIS_URL));
  });
  afterAll(async () => {
    await queues.runs.obliterate({ force: true }).catch(() => undefined);
    await queues.close();
    await app.close();
    await resetDb(owner);
    await owner.$disconnect();
  });

  beforeEach(async () => {
    await resetDb(owner);
    await queues.runs.obliterate({ force: true }).catch(() => undefined);
    org = await makeOrg(owner, "kk");
    admin = await makeUser(owner, "admin");
    helpdesk = await makeUser(owner, "helpdesk");
    auditor = await makeUser(owner, "auditor");
    await owner.roleAssignment.createMany({
      data: [
        { organisationId: org.id, portalUserId: admin.user.id, role: "organisation_admin" },
        { organisationId: org.id, portalUserId: helpdesk.user.id, role: "helpdesk_operator" },
        { organisationId: org.id, portalUserId: auditor.user.id, role: "read_only_auditor" },
      ],
    });
    const keyRing = new KeyRing(Buffer.from(TEST_MASTER_KEY, "base64"));
    const dataKeyEnc = keyRing.newDataKey(org.id);
    await owner.organisation.update({ where: { id: org.id }, data: { dataKeyEnc } });
    const p = await owner.person.create({ data: { organisationId: org.id, displayName: "Ann Lee" } });
    personId = p.id;
    await owner.sourceRecord.create({ data: { organisationId: org.id, recordType: "contact", externalId: "1", personId, firstName: "Ann", lastName: "Lee", email: "ann@gmail.test", tagIds: ["10"] } });
    await owner.sourceRecord.create({ data: { organisationId: org.id, recordType: "user", externalId: "u1", personId, contactExternalId: "1", icalUrlEnc: keyRing.encrypt(org.id, dataKeyEnc, "https://kk.charitysuite.com/ical/secret-token") } });
    await owner.sourceTag.createMany({ data: [{ organisationId: org.id, externalId: "10", name: "Volunteers", memberIds: ["1"] }, { organisationId: org.id, externalId: "11", name: "Smart: under 18", isSmart: true }] });
    await owner.cloudConnection.create({ data: { organisationId: org.id, kind: "m365", tenantRef: "11111111-2222-3333-4444-555555555555" } });
    const i = await owner.cloudIdentity.create({ data: { organisationId: org.id, provider: "m365", externalId: "u-ann", username: "ann.lee@kk.test", primaryEmail: "ann.lee@kk.test" } });
    identityId = i.id;
    await owner.identityLink.create({ data: { organisationId: org.id, personId, cloudIdentityId: identityId, method: "suggested", status: "suggested", confidence: 70, reason: "Same name" } });
  });

  it("stores source credentials encrypted and never returns the secret", async () => {
    await as(admin).put("/integrations/source", { kind: "charitysuite", clientId: "client-abc", clientSecret: "super-secret-value", writeEnabled: true }).expect(200);
    const row = await owner.sourceConnection.findFirstOrThrow();
    expect(row.secretEnc).not.toContain("super-secret-value");
    const res = await as(auditor).get("/integrations").expect(200);
    expect(JSON.stringify(res.body)).not.toContain("super-secret-value");
    expect(JSON.stringify(res.body)).not.toContain(row.secretEnc);
    expect(res.body.source).toMatchObject({ kind: "charitysuite", clientId: "client-abc", writeEnabled: true });
    await as(auditor).put("/integrations/source", { kind: "charitysuite", clientId: "x-1234", clientSecret: "12345678" }).expect(403);
  });

  it("shows a person without exposing their calendar feed URL", async () => {
    const list = await as(auditor).get("/people?q=ann").expect(200);
    expect(list.body.total).toBe(1);
    const res = await as(auditor).get(`/people/${personId}`).expect(200);
    const text = JSON.stringify(res.body);
    expect(text).not.toContain("secret-token");
    expect(text).not.toContain("icalUrlEnc");
    expect(res.body.sourceRecords.find((r: { recordType: string }) => r.recordType === "user").hasCalendarFeed).toBe(true);
    expect(res.body.sourceRecords.find((r: { recordType: string }) => r.recordType === "contact").tags).toEqual([{ id: "10", name: "Volunteers" }]);
  });

  it("stores organisation branding safely and serves the logo", async () => {
    await as(admin).put("/branding", { displayName: "Kidz Klub", accentColor: "#FFD400" }).expect(200);
    const b = await as(auditor).get("/branding").expect(200);
    expect(b.body).toMatchObject({ displayName: "Kidz Klub", accentColor: "#ffd400", logo: null });
    expect(b.body.palette.adjusted).toBe(true);
    await as(admin).put("/branding", { accentColor: "red;}body{display:none" }).expect(400);
    await as(auditor).put("/branding", { accentColor: "#000000" }).expect(403);

    const png = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8cfc0f01f0005000201a2dd2c3a0000000049454e44ae426082", "hex");
    const up = (body: Buffer, user = admin) => http.put(`/api/orgs/${org.id}/branding/logo`).set("Cookie", user.cookie).set("Origin", WEB_ORIGIN).set("Content-Type", "image/png").send(body);
    await up(Buffer.from("<svg xmlns='http://www.w3.org/2000/svg' onload='alert(1)'/>")).expect(400);
    await up(png, auditor).expect(403);
    const saved = await up(png).expect(200);
    expect(saved.body.logo.version).toHaveLength(16);
    const img = await as(auditor).get("/branding/logo").expect(200);
    expect(img.headers["content-type"]).toBe("image/png");
    expect(img.headers["x-content-type-options"]).toBe("nosniff");
    expect(Buffer.compare(img.body as Buffer, png)).toBe(0);
    await http.get(`/api/orgs/${org.id}/branding/logo`).expect(401);
    await http.delete(`/api/orgs/${org.id}/branding/logo`).set("Cookie", admin.cookie).set("Origin", WEB_ORIGIN).expect(200);
    await as(auditor).get("/branding/logo").expect(404);
    const actions = (await owner.auditEvent.findMany({ where: { organisationId: org.id, action: { startsWith: "branding." } } })).map((a) => a.action);
    expect(actions).toEqual(expect.arrayContaining(["branding.update", "branding.logo.update", "branding.logo.remove"]));
  });

  it("reports which source logins are ready for single sign-on", async () => {
    await owner.identityLink.updateMany({ data: { status: "active" } });
    await owner.cloudIdentity.update({ where: { id: identityId }, data: { personId } });
    await owner.sourceRecord.updateMany({ where: { externalId: "u1" }, data: { email: "Ann.Lee@kk.test" } });
    const p2 = await owner.person.create({ data: { organisationId: org.id, displayName: "Bo Ray" } });
    await owner.sourceRecord.create({ data: { organisationId: org.id, recordType: "user", externalId: "u2", personId: p2.id, firstName: "Bo", lastName: "Ray", email: "bo@gmail.test" } });
    await owner.cloudIdentity.create({ data: { organisationId: org.id, provider: "m365", externalId: "u-bo", username: "bo.ray@kk.test", primaryEmail: "bo.ray@kk.test", personId: p2.id } });
    const res = await as(auditor).get("/reports/sso-readiness").expect(200);
    expect(res.body.summary).toEqual({ ready: 1, email_mismatch: 1 });
    expect(res.body.rows.find((r: { sourceEmail: string }) => r.sourceEmail === "bo@gmail.test")).toMatchObject({ status: "email_mismatch", cloudEmail: "bo.ray@kk.test" });
  });

  it("approves a suggested match, then an unlink sticks and releases the ledger", async () => {
    const sugg = await as(auditor).get("/matching").expect(200);
    expect(sugg.body).toHaveLength(1);
    await as(auditor).post(`/matching/${sugg.body[0].id}/approve`).expect(403);
    await as(admin).post(`/matching/${sugg.body[0].id}/approve`).expect(201);
    expect((await owner.cloudIdentity.findUniqueOrThrow({ where: { id: identityId } })).personId).toBe(personId);
    await as(admin).post(`/matching/${sugg.body[0].id}/approve`).expect(409);

    await owner.managedResource.create({ data: { organisationId: org.id, provider: "m365", kind: "account", subjectRef: "u-ann", targetRef: "account", ownerType: "rule" } });
    const un = await as(admin).post("/matching/unlink", { cloudIdentityId: identityId, reason: "Shared account" }).expect(201);
    expect(un.body.releasedResources).toBe(1);
    const link = await owner.identityLink.findFirstOrThrow({ where: { cloudIdentityId: identityId } });
    expect(link.status).toBe("unlinked");
  });

  it("enforces per-action permissions and requires a reason to disable", async () => {
    await as(auditor).post(`/identities/${identityId}/actions`, { action: "reset_password" }).expect(403);
    await as(helpdesk).post(`/identities/${identityId}/actions`, { action: "disable_user", reason: "x" }).expect(403);
    await as(admin).post(`/identities/${identityId}/actions`, { action: "disable_user" }).expect(403);
    const ok = await as(helpdesk).post(`/identities/${identityId}/actions`, { action: "reset_password" }).expect(201);
    const job = await queues.runs.getJob(`action-${ok.body.runId}`);
    expect(job?.data).toMatchObject({ organisationId: org.id, type: "action" });
    await as(admin).post(`/identities/${identityId}/actions`, { action: "google_2sv_off", reason: "lost phone" }).expect(400);
    await as(admin).post(`/identities/${identityId}/actions`, { action: "rm -rf" }).expect(400);
  });

  it("reveals a handed-over credential once", async () => {
    const keyRing = new KeyRing(Buffer.from(TEST_MASTER_KEY, "base64"));
    const o = await owner.organisation.findUniqueOrThrow({ where: { id: org.id } });
    const c = await owner.credentialHandover.create({ data: { organisationId: org.id, personId, provider: "m365", kind: "initial_password", username: "ann.lee@kk.test", secretEnc: keyRing.encrypt(org.id, o.dataKeyEnc!, "Tmp-Pass-123!"), expiresAt: new Date(Date.now() + 3600_000) } });
    const list = await as(helpdesk).get("/credentials").expect(200);
    expect(JSON.stringify(list.body)).not.toContain("Tmp-Pass");
    await as(auditor).post(`/credentials/${c.id}/reveal`).expect(403);
    const shown = await as(helpdesk).post(`/credentials/${c.id}/reveal`).expect(201);
    expect(shown.body.secret).toBe("Tmp-Pass-123!");
    await as(helpdesk).post(`/credentials/${c.id}/reveal`).expect(410);
    const audit = await owner.auditEvent.findMany({ where: { action: "credential.revealed" } });
    expect(audit).toHaveLength(1);
    expect(JSON.stringify(audit.map((a) => a.detail))).not.toContain("Tmp-Pass");
  });

  it("validates rules and previews who they match", async () => {
    await as(admin).post("/rules", { name: "x", conditions: {}, actions: [] }).expect(400);
    await as(admin).post("/rules", { name: "Bad", conditions: { all: [{ type: "tag", tagId: "10", op: "has" }] }, actions: [{ type: "delete_user" }] }).expect(400);
    const rule = { name: "Volunteer accounts", conditions: { all: [{ type: "tag", tagId: "10", op: "has" }] }, actions: [{ type: "ensure_account", provider: "m365", createIfMissing: true }] };
    const prev = await as(auditor).post("/rules/preview", rule).expect(201);
    expect(prev.body.matched).toBe(1);
    await as(auditor).post("/rules", rule).expect(403);
    const created = await as(admin).post("/rules", rule).expect(201);
    const upd = await as(admin).patch(`/rules/${created.body.id}`, { enabled: false }).expect(200);
    expect(upd.body.version).toBe(2);
  });

  it("refuses to write into smart tags and dynamic groups", async () => {
    await owner.cloudGroup.create({ data: { organisationId: org.id, provider: "m365", externalId: "g-dyn", name: "All staff (dynamic)", groupType: "security", isDynamic: true } });
    await owner.cloudGroup.create({ data: { organisationId: org.id, provider: "m365", externalId: "g-vol", name: "Volunteers", groupType: "security" } });
    await as(admin).post("/mappings", { sourceTagExternalId: "11", provider: "m365", cloudGroupExternalId: "g-vol", direction: "cloud_to_source" }).expect(400);
    await as(admin).post("/mappings", { sourceTagExternalId: "10", provider: "m365", cloudGroupExternalId: "g-dyn" }).expect(400);
    // Two-way sync is switched off (D12).
    await as(admin).post("/mappings", { sourceTagExternalId: "10", provider: "m365", cloudGroupExternalId: "g-vol", direction: "bidirectional" }).expect(400);
    await as(admin).post("/mappings", { sourceTagExternalId: "10", provider: "m365", cloudGroupExternalId: "g-vol" }).expect(201);
  });

  it("validates schedules and keeps the last administrator", async () => {
    await as(admin).patch("/settings", { syncSchedule: ["*/5 * * * *"] }).expect(400);
    const ok = await as(admin).patch("/settings", { syncSchedule: ["0 7 * * *", "0 19 * * *"], massChangeAbsolute: 10, attributeAuthority: { firstName: "cloud" } }).expect(200);
    expect(ok.body.syncSchedule).toEqual(["0 7 * * *", "0 19 * * *"]);
    await as(admin).put(`/members/${admin.user.id}/roles`, { roles: [{ role: "read_only_auditor" }] }).expect(409);
    const policy = await as(admin).put("/username-policies", { provider: "m365", domain: "kk.test", pattern: "{first}.{last}" }).expect(200);
    expect(policy.body.example).toBe("mary-jane.oneill@kk.test");
  });

  it("asks for approval before each change unless switched to automatic", async () => {
    const st = await as(admin).get("/settings").expect(200);
    expect(st.body.settings.approvalMode).toBe("every_change");
    await as(helpdesk).patch("/settings", { approvalMode: "automatic" }).expect(403);
    const stale = await makeUser(owner, "stale-admin", { authAgeSeconds: 3600 });
    await owner.roleAssignment.create({ data: { organisationId: org.id, portalUserId: stale.user.id, role: "organisation_admin" } });
    const stepUp = await as(stale).patch("/settings", { approvalMode: "automatic" }).expect(403);
    expect(stepUp.body.code).toBe("step_up_required");
    const off = await as(admin).patch("/settings", { approvalMode: "automatic" }).expect(200);
    expect(off.body.approvalMode).toBe("automatic");
    await as(admin).patch("/settings", { approvalMode: "sometimes" }).expect(400);

    const run = await owner.syncRun.create({ data: { organisationId: org.id, kind: "sync", trigger: "manual", status: "awaiting_approval" } });
    const base = { organisationId: org.id, runId: run.id, provider: "m365", personId, target: {}, destructive: false, status: "held" as const };
    const a = await owner.changeItem.create({ data: { ...base, seq: 0, op: "create_user", reason: "Volunteer tag", idempotencyKey: "a" } });
    const b = await owner.changeItem.create({ data: { ...base, seq: 1, op: "add_group_member", reason: "Volunteer tag", idempotencyKey: "b" } });
    await owner.approval.create({ data: { organisationId: org.id, runId: run.id, kind: "every_change", summary: {} } });

    await as(helpdesk).post(`/runs/${run.id}/changes/decide`, { all: true, approve: true }).expect(403);
    await as(admin).post(`/runs/${run.id}/changes/decide`, { approve: true }).expect(400);
    const one = await as(admin).post(`/runs/${run.id}/changes/decide`, { itemIds: [a.id], approve: true }).expect(201);
    expect(one.body).toMatchObject({ decided: 1, remaining: 1 });
    await as(admin).post(`/runs/${run.id}/changes/decide`, { itemIds: [a.id], approve: false }).expect(409);
    const rest = await as(admin).post(`/runs/${run.id}/changes/decide`, { all: true, approve: false }).expect(201);
    expect(rest.body).toMatchObject({ decided: 1, remaining: 0 });
    expect((await owner.changeItem.findUniqueOrThrow({ where: { id: a.id } })).status).toBe("planned");
    expect((await owner.changeItem.findUniqueOrThrow({ where: { id: b.id } })).status).toBe("skipped");
    expect((await owner.approval.findFirstOrThrow({ where: { runId: run.id } })).status).toBe("approved");
    const jobs = await queues.runs.getJobs(["waiting", "prioritized", "delayed"]);
    expect(jobs.filter((j) => j.data.type === "resume" && j.data.runId === run.id)).toHaveLength(2);
  });

  it("starts one manual sync at a time", async () => {
    const r = await as(admin).post("/runs", { dryRun: true }).expect(201);
    expect(await queues.runs.getJob(`sync-${r.body.runId}`)).toBeTruthy();
    await as(admin).post("/runs").expect(409);
    await as(auditor).post("/runs").expect(403);
    const detail = await as(auditor).get(`/runs/${r.body.runId}`).expect(200);
    expect(detail.body.run.dryRun).toBe(true);
  });

  it("gives platform staff read-only access only while a grant is active", async () => {
    const staff = await makeUser(owner, "staff");
    await owner.portalUser.update({ where: { id: staff.user.id }, data: { isPlatformOwner: true } });
    await as(staff).get("").expect(404);
    await http.post(`/api/orgs/${org.id}/support-grants`).set("Cookie", admin.cookie).set("Origin", WEB_ORIGIN).send({ portalUserEmail: "nobody@example.test", hours: 2, reason: "Investigating a sync" }).expect(400);
    const g = await as(admin).post("/support-grants", { portalUserEmail: "staff@example.test", hours: 2, reason: "Investigating a sync" }).expect(201);
    await as(staff).get("/people").expect(200);
    await as(staff).post("/runs").expect(403);
    const me = await http.get("/api/me").set("Cookie", staff.cookie).expect(200);
    expect(me.body.supportAccess.map((o: { id: string }) => o.id)).toEqual([org.id]);
    await http.delete(`/api/orgs/${org.id}/support-grants/${g.body.id}`).set("Cookie", admin.cookie).set("Origin", WEB_ORIGIN).expect(200);
    await as(staff).get("/people").expect(404);
  });

  it("limits the platform console to platform owners", async () => {
    await http.get("/api/platform/organisations").set("Cookie", admin.cookie).expect(403);
    const staff = await makeUser(owner, "owner");
    await owner.portalUser.update({ where: { id: staff.user.id }, data: { isPlatformOwner: true } });
    const created = await http.post("/api/platform/organisations").set("Cookie", staff.cookie).set("Origin", WEB_ORIGIN).send({ name: "Second Charity", slug: "second", adminEmail: "Boss@Second.test", idp: "google" }).expect(201);
    const list = await http.get("/api/platform/organisations").set("Cookie", staff.cookie).expect(200);
    expect(list.body.map((o: { slug: string }) => o.slug).sort()).toEqual(["kk", "second"]);
    expect(JSON.stringify(list.body)).not.toContain("Ann");
    await http.post(`/api/platform/organisations/${created.body.id}/status`).set("Cookie", staff.cookie).set("Origin", WEB_ORIGIN).send({ status: "suspended", reason: "Unpaid" }).expect(201);
    expect((await owner.organisation.findUniqueOrThrow({ where: { id: created.body.id } })).status).toBe("suspended");
    expect((await owner.portalInvite.findFirstOrThrow({ where: { organisationId: created.body.id } })).email).toBe("boss@second.test");
  });

  it("summarises the organisation on the dashboard", async () => {
    const res = await as(auditor).get("/dashboard").expect(200);
    expect(res.body).toMatchObject({ people: 1, identities: 1, pendingSuggestions: 1 });
  });
});
