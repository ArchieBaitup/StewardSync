import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { KeyRing } from "@stewardsync/core";
import { createPrismaClient, type PrismaClient } from "@stewardsync/db";
import { Redis } from "ioredis";
import {
  createActionRun,
  createRetryRun,
  createRun,
  decideApproval,
  decideChanges,
  lastFireBetween,
  Queues,
  redisConnection,
  resumeRun,
  revealCredential,
  runAction,
  runRetry,
  runSync,
  applyRetention,
  schedulerTick,
  validateCron,
  type SyncDeps,
} from "../src";
import { fakeFetch, fakeState, type FakeState } from "./fakes";

const OWNER_URL = process.env.TEST_OWNER_DATABASE_URL ?? "postgresql://stewardsync_owner:owner@localhost:5432/stewardsync";
const APP_URL = process.env.TEST_DATABASE_URL ?? "postgresql://stewardsync_app:app@localhost:5432/stewardsync";
const REDIS_URL = process.env.TEST_REDIS_URL ?? "redis://localhost:6379";

const VOL = 10;
const SUP = 20;
const keyRing = new KeyRing(randomBytes(32));

let owner: PrismaClient;
let app: PrismaClient;
let s: FakeState;
let deps: SyncDeps;
let orgId: string;
let ruleId: string;

async function resetDb() {
  await owner.$executeRawUnsafe(
    `TRUNCATE audit_event, portal_invite, role_assignment, portal_session, portal_user, organisation RESTART IDENTITY CASCADE`,
  );
}

async function seedOrg(opts: { massChangeAbsolute?: number; approvalMode?: "every_change" | "automatic" } = {}) {
  const org = await owner.organisation.create({ data: { name: "Kidz Klub Test", slug: `kk-${Date.now()}` } });
  const dataKeyEnc = keyRing.newDataKey(org.id);
  await owner.organisation.update({ where: { id: org.id }, data: { dataKeyEnc } });
  await owner.organisationSettings.create({ data: { organisationId: org.id, massChangeAbsolute: opts.massChangeAbsolute ?? 25, approvalMode: opts.approvalMode ?? "automatic" } });
  await owner.sourceConnection.create({
    data: { organisationId: org.id, kind: "charitysuite", clientId: "cs-client", secretEnc: keyRing.encrypt(org.id, dataKeyEnc, "cs-secret"), writeEnabled: true },
  });
  const cloud = await owner.cloudConnection.create({ data: { organisationId: org.id, kind: "m365", tenantRef: "11111111-2222-3333-4444-555555555555", config: { defaultUsageLocation: "GB" } } });
  await owner.usernamePolicy.create({ data: { organisationId: org.id, cloudConnectionId: cloud.id, domain: "kidzklub.test", pattern: "{first}.{last}" } });
  const rule = await owner.rule.create({
    data: {
      organisationId: org.id,
      name: "Volunteer accounts",
      priority: 10,
      conditions: { all: [{ type: "tag", tagId: String(VOL), op: "has" }] },
      actions: [
        { type: "ensure_account", provider: "m365", createIfMissing: true },
        { type: "add_to_group", provider: "m365", groupId: "g-vol" },
        { type: "write_back_email", provider: "m365" },
      ],
    },
  });
  orgId = org.id;
  ruleId = rule.id;
}

function seedDirectory() {
  s.contacts = [
    { id: 1, first_name: "Ann", last_name: "Lee", email: "ann.personal@gmail.test", status: "active" },
    { id: 2, first_name: "Bob", last_name: "Ray", email: "bob@kidzklub.test", status: "active" },
    { id: 3, first_name: "Cara", last_name: "Supporter", email: "cara@example.test", status: "active" },
  ];
  s.tags = [
    { id: VOL, name: "Volunteers" },
    { id: SUP, name: "Adult supporters" },
  ];
  s.tagMembers = { [VOL]: [1, 2], [SUP]: [3] };
  // Bob already has an account under a different username: it must be linked, never renamed.
  s.users = [{ id: "u-bob", userPrincipalName: "bray@kidzklub.test", mail: "bob@kidzklub.test", proxyAddresses: ["SMTP:bob@kidzklub.test", "smtp:bray@kidzklub.test"], givenName: "Bob", surname: "Ray", displayName: "Bob Ray", accountEnabled: true, assignedLicenses: [] }];
  s.groups = [{ id: "g-vol", displayName: "Volunteers", securityEnabled: true, mailEnabled: false, groupTypes: [], mail: null, members: [] }];
}

async function sync(dryRun = false) {
  const run = await createRun(app, orgId, { trigger: "manual", dryRun });
  const outcome = await runSync(deps, orgId, run.id);
  const items = await owner.changeItem.findMany({ where: { runId: run.id }, orderBy: { seq: "asc" } });
  return { run, outcome, items };
}

beforeAll(() => {
  owner = createPrismaClient(OWNER_URL);
  app = createPrismaClient(APP_URL);
});
afterAll(async () => {
  await resetDb();
  await owner.$disconnect();
  await app.$disconnect();
});
beforeEach(async () => {
  await resetDb();
  s = fakeState();
  seedDirectory();
  deps = {
    prisma: app,
    platform: { keyRing, m365App: { clientId: "app", clientSecret: "secret" }, googleServiceAccount: null, redisUrl: REDIS_URL },
    runPwsh: async () => {
      throw new Error("PowerShell is not used in these tests");
    },
    fetch: fakeFetch(s),
    sleep: async () => undefined,
  };
  await seedOrg();
});

describe("full sync against CharitySuite and Microsoft 365 fakes", () => {
  it("creates, links and groups volunteers, writes back the email (D5), and leaves supporters alone", async () => {
    const { outcome, items } = await sync();
    expect(outcome.status).toBe("completed");
    expect(items.every((i) => i.status === "applied")).toBe(true);

    // Ann: new account with the policy username.
    const ann = s.users.find((u) => u.userPrincipalName === "ann.lee@kidzklub.test");
    expect(ann).toBeDefined();
    // Bob: linked, not renamed.
    expect(s.users.find((u) => u.id === "u-bob")!.userPrincipalName).toBe("bray@kidzklub.test");
    expect(s.calls.some((c) => c.method === "PATCH" && c.url.endsWith("/users/u-bob") && JSON.stringify(c.body).includes("userPrincipalName"))).toBe(false);
    // Both in the group.
    expect(s.groups[0]!.members.sort()).toEqual([ann!.id, "u-bob"].sort());
    // Cara (supporter) has no account.
    expect(s.users).toHaveLength(2);

    // D5: Ann's main email is now the organisation address; old one kept in a note first.
    expect(s.contacts.find((c) => c.id === 1)!.email).toBe("ann.lee@kidzklub.test");
    expect(s.notes).toEqual([{ contactId: 1, content: expect.stringContaining("ann.personal@gmail.test") }]);
    const noteIdx = s.calls.findIndex((c) => c.url.endsWith("/contacts/1/notes"));
    const putIdx = s.calls.findIndex((c) => c.method === "PUT" && c.url.endsWith("/contacts/1"));
    expect(noteIdx).toBeGreaterThan(-1);
    expect(noteIdx).toBeLessThan(putIdx);
    // Bob's existing account wasn't created by us, so his contact email is untouched.
    expect(s.contacts.find((c) => c.id === 2)!.email).toBe("bob@kidzklub.test");

    // Ledger and handover.
    const ledger = await owner.managedResource.findMany({ where: { organisationId: orgId } });
    expect(ledger.filter((l) => l.kind === "account").map((l) => l.subjectRef).sort()).toEqual([ann!.id, "u-bob"].sort());
    const creds = await owner.credentialHandover.findMany();
    expect(creds).toHaveLength(1);
    expect(creds[0]!.username).toBe("ann.lee@kidzklub.test");

    // Audit trail never contains the initial password.
    const audit = await owner.auditEvent.findMany({ where: { organisationId: orgId } });
    expect(audit.length).toBeGreaterThanOrEqual(items.length);
    const pw = s.calls.find((c) => c.method === "POST" && c.url.endsWith("/v1.0/users"))!.body as { passwordProfile: { password: string } };
    expect(JSON.stringify(audit.map((a) => a.detail))).not.toContain(pw.passwordProfile.password);
  });

  it("is idempotent: a second run plans nothing", async () => {
    await sync();
    const second = await sync();
    expect(second.outcome.status).toBe("completed");
    expect(second.items.map((i) => `${i.op}:${i.reason}`)).toEqual([]);
  });

  it("dry run plans but changes nothing", async () => {
    const { outcome, items } = await sync(true);
    expect(outcome.status).toBe("completed");
    expect(items.length).toBeGreaterThan(0);
    expect(items.every((i) => i.status === "planned")).toBe(true);
    expect(s.users).toHaveLength(1);
    expect(s.calls.filter((c) => c.method !== "GET" && !c.url.includes("login.")).length).toBe(0);
  });

  it("offboards a volunteer who lost the tag: disables and removes owned access, never deletes", async () => {
    await sync();
    s.tagMembers[VOL] = [2];
    const { outcome, items } = await sync();
    expect(outcome.status).toBe("completed");
    expect(items.map((i) => i.op).sort()).toEqual(["disable_user", "remove_group_member"]);
    const ann = s.users.find((u) => u.userPrincipalName === "ann.lee@kidzklub.test")!;
    expect(ann.accountEnabled).toBe(false);
    expect(s.groups[0]!.members).toEqual(["u-bob"]);
    expect(s.calls.some((c) => c.method === "DELETE" && c.url.includes("/users/"))).toBe(false);
  });

  it("holds a mass change for approval, then applies it once approved", async () => {
    await owner.organisationSettings.update({ where: { organisationId: orgId }, data: { massChangeAbsolute: 1, massChangePercent: 1 } });
    await sync();
    s.tagMembers[VOL] = [];
    const { run, outcome, items } = await sync();
    expect(outcome.status).toBe("awaiting_approval");
    expect(items.filter((i) => i.destructive).every((i) => i.status === "held")).toBe(true);
    expect(s.users.every((u) => u.accountEnabled)).toBe(true);

    const approval = await owner.approval.findFirstOrThrow({ where: { runId: run.id } });
    expect(approval.kind).toBe("mass_change");
    const decided = await decideApproval(app, orgId, approval.id, "user-1", true);
    expect(decided.resume).toBe(true);
    const resumed = await resumeRun(deps, orgId, run.id);
    expect(resumed.status).toBe("completed");
    expect(s.users.every((u) => !u.accountEnabled)).toBe(true);
  });

  it("rejecting a held run skips the removals", async () => {
    await owner.organisationSettings.update({ where: { organisationId: orgId }, data: { massChangeAbsolute: 1, massChangePercent: 1 } });
    await sync();
    s.tagMembers[VOL] = [];
    const { run } = await sync();
    const approval = await owner.approval.findFirstOrThrow({ where: { runId: run.id } });
    await decideApproval(app, orgId, approval.id, "user-1", false);
    await resumeRun(deps, orgId, run.id);
    expect(s.users.every((u) => u.accountEnabled)).toBe(true);
    const items = await owner.changeItem.findMany({ where: { runId: run.id } });
    expect(items.filter((i) => i.destructive).every((i) => i.status === "skipped")).toBe(true);
  });

  it("drops removals when the source read is incomplete", async () => {
    await sync();
    s.tagMembers[VOL] = [];
    s.failOn = { match: "/addressbook/tags", status: 403 };
    const { outcome } = await sync();
    // A failed source read fails the run; nothing is removed.
    expect(outcome.status).toBe("failed");
    expect(s.users.every((u) => u.accountEnabled)).toBe(true);
  });

  it("records a failure and lets the item be retried", async () => {
    s.failOn = { match: "/groups/g-vol/members/$ref", status: 403 };
    const { outcome, items } = await sync();
    expect(outcome.status).toBe("partial");
    const failed = items.find((i) => i.status === "failed")!;
    expect(failed.op).toBe("add_group_member");
    expect(failed.error).toBeTruthy();
    const retry = await createRetryRun(app, orgId, failed.id, "user-1");
    const r = await runRetry(deps, orgId, retry.id);
    expect(r.status).toBe("completed");
    expect(s.groups[0]!.members).toHaveLength(2);
  });
});

describe("approval for every change (the default)", () => {
  beforeEach(async () => {
    await owner.organisationSettings.update({ where: { organisationId: orgId }, data: { approvalMode: "every_change" } });
  });

  it("new organisations ask before every change by default", async () => {
    const org = await owner.organisation.create({ data: { name: "Default", slug: `d-${Date.now()}` } });
    const st = await owner.organisationSettings.create({ data: { organisationId: org.id } });
    expect(st.approvalMode).toBe("every_change");
  });

  it("holds every change and touches nothing until approved", async () => {
    const { run, outcome, items } = await sync();
    expect(outcome.status).toBe("awaiting_approval");
    expect(items.length).toBeGreaterThan(0);
    expect(items.every((i) => i.status === "held")).toBe(true);
    expect(s.users.find((u) => u.userPrincipalName === "ann.lee@kidzklub.test")).toBeUndefined();
    const approval = await owner.approval.findFirstOrThrow({ where: { runId: run.id } });
    expect(approval.kind).toBe("every_change");
  });

  it("applies only the approved changes and skips the rejected ones", async () => {
    const { run, items } = await sync();
    const create = items.find((i) => i.op === "create_user" && JSON.stringify(i.target).includes("ann"))!;
    const others = items.filter((i) => i.id !== create.id);
    await decideChanges(app, orgId, run.id, { itemIds: [create.id], approve: true, decidedBy: "user-1" });
    let resumed = await resumeRun(deps, orgId, run.id);
    expect(resumed.status).toBe("awaiting_approval");
    expect(s.users.some((u) => u.userPrincipalName === "ann.lee@kidzklub.test")).toBe(true);

    await decideChanges(app, orgId, run.id, { approve: false, decidedBy: "user-1" });
    resumed = await resumeRun(deps, orgId, run.id);
    expect(resumed.status).toBe("completed");
    const after = await owner.changeItem.findMany({ where: { runId: run.id } });
    expect(after.find((i) => i.id === create.id)!.status).toBe("applied");
    expect(after.filter((i) => others.some((o) => o.id === i.id)).every((i) => i.status === "skipped" && i.error === "Rejected by an administrator.")).toBe(true);
    const approval = await owner.approval.findFirstOrThrow({ where: { runId: run.id } });
    expect(approval.status).toBe("approved");
    const audit = await owner.auditEvent.findMany({ where: { action: { in: ["change.approved", "change.rejected"] } } });
    expect(audit.map((a) => a.action).sort()).toEqual(["change.approved", "change.rejected"]);
  });

  it("approve all applies the whole run", async () => {
    const { run } = await sync();
    await decideChanges(app, orgId, run.id, { approve: true, decidedBy: "user-1" });
    const resumed = await resumeRun(deps, orgId, run.id);
    expect(resumed.status).toBe("completed");
    expect(s.users.some((u) => u.userPrincipalName === "ann.lee@kidzklub.test")).toBe(true);
    const again = await sync();
    expect(again.items).toHaveLength(0);
    expect(again.outcome.status).toBe("completed");
  });

  it("refuses to decide a change twice or one from another run", async () => {
    const { run, items } = await sync();
    await decideChanges(app, orgId, run.id, { itemIds: [items[0]!.id], approve: false, decidedBy: "user-1" });
    await expect(decideChanges(app, orgId, run.id, { itemIds: [items[0]!.id], approve: true, decidedBy: "user-1" })).rejects.toThrow(/already been decided/);
  });

  it("a newer sync replaces changes still waiting on an older run", async () => {
    const first = await sync();
    const second = await sync();
    expect(second.outcome.status).toBe("awaiting_approval");
    const old = await owner.syncRun.findUniqueOrThrow({ where: { id: first.run.id } });
    expect(old.status).toBe("completed");
    const oldItems = await owner.changeItem.findMany({ where: { runId: first.run.id } });
    expect(oldItems.every((i) => i.status === "skipped")).toBe(true);
    const oldApproval = await owner.approval.findFirstOrThrow({ where: { runId: first.run.id } });
    expect(oldApproval.status).toBe("expired");
  });

  it("dry runs never wait for approval", async () => {
    const { outcome, items } = await sync(true);
    expect(outcome.status).toBe("completed");
    expect(items.every((i) => i.status === "planned")).toBe(true);
  });

  it("switching to automatic applies changes straight away", async () => {
    await owner.organisationSettings.update({ where: { organisationId: orgId }, data: { approvalMode: "automatic" } });
    const { outcome } = await sync();
    expect(outcome.status).toBe("completed");
    expect(s.users.some((u) => u.userPrincipalName === "ann.lee@kidzklub.test")).toBe(true);
  });
});

describe("delegated actions", () => {
  it("an administrator's disable holds against the next sync until re-enabled", async () => {
    await sync();
    const bob = await owner.cloudIdentity.findFirstOrThrow({ where: { externalId: "u-bob" } });
    const run = await createActionRun(app, orgId, { action: "disable_user", cloudIdentityId: bob.id, requestedBy: "user-1", reason: "Safeguarding concern" });
    expect((await runAction(deps, orgId, run.id)).status).toBe("completed");
    expect(s.users.find((u) => u.id === "u-bob")!.accountEnabled).toBe(false);

    const next = await sync();
    expect(next.items.map((i) => i.op)).not.toContain("enable_user");
    expect(s.users.find((u) => u.id === "u-bob")!.accountEnabled).toBe(false);

    const en = await createActionRun(app, orgId, { action: "enable_user", cloudIdentityId: bob.id, requestedBy: "user-1" });
    await runAction(deps, orgId, en.id);
    expect(s.users.find((u) => u.id === "u-bob")!.accountEnabled).toBe(true);
    const audit = await owner.auditEvent.findMany({ where: { action: "change.disable_user" } });
    expect(audit).toHaveLength(1);
  });

  it("password reset stores a one-time credential that can be revealed once", async () => {
    await sync();
    const bob = await owner.cloudIdentity.findFirstOrThrow({ where: { externalId: "u-bob" } });
    const run = await createActionRun(app, orgId, { action: "reset_password", cloudIdentityId: bob.id, requestedBy: "user-1" });
    expect((await runAction(deps, orgId, run.id)).status).toBe("completed");
    const cred = await owner.credentialHandover.findFirstOrThrow({ where: { kind: "password_reset" } });
    const shown = await revealCredential(app, keyRing, orgId, cred.id, "user-1");
    expect(shown.secret).toBe(s.users.find((u) => u.id === "u-bob")!.passwordProfile.password);
    await expect(revealCredential(app, keyRing, orgId, cred.id, "user-1")).rejects.toThrow(/already been shown/);
    const audit = await owner.auditEvent.findMany({ where: { organisationId: orgId } });
    expect(JSON.stringify(audit.map((a) => a.detail))).not.toContain(shown.secret);
  });

  it("refuses Google-only actions on a Microsoft account", async () => {
    await sync();
    const bob = await owner.cloudIdentity.findFirstOrThrow({ where: { externalId: "u-bob" } });
    await expect(createActionRun(app, orgId, { action: "google_2sv_off", cloudIdentityId: bob.id, requestedBy: "u" })).rejects.toThrow(/Google Workspace/);
  });

  it("can't see another organisation's runs (RLS)", async () => {
    const { run } = await sync(true);
    const other = await owner.organisation.create({ data: { name: "Other", slug: "other" } });
    await expect(runSync(deps, other.id, run.id)).rejects.toThrow();
  });
});

describe("scheduler", () => {
  it("fires at 06:00 London time in both GMT and BST", () => {
    // Winter: 06:00 GMT = 06:00 UTC.
    expect(lastFireBetween("0 6 * * *", new Date("2026-12-21T05:59:00Z"), new Date("2026-12-21T06:00:30Z"))?.toISOString()).toBe("2026-12-21T06:00:00.000Z");
    // Summer: 06:00 BST = 05:00 UTC.
    expect(lastFireBetween("0 6 * * *", new Date("2027-07-01T04:59:00Z"), new Date("2027-07-01T05:00:30Z"))?.toISOString()).toBe("2027-07-01T05:00:00.000Z");
    expect(lastFireBetween("0 6 * * *", new Date("2027-07-01T06:00:00Z"), new Date("2027-07-01T06:01:00Z"))).toBeNull();
  });

  it("rejects schedules that are too frequent or malformed", () => {
    expect(validateCron("0 6,18 * * *")).toBe(true);
    expect(validateCron("*/5 * * * *")).toBe(false);
    expect(validateCron("not a cron")).toBe(false);
  });

  it("creates one run per fire time, even if ticked twice", async () => {
    const redis = new Redis(REDIS_URL, { maxRetriesPerRequest: null });
    const queues = new Queues(redisConnection(REDIS_URL));
    try {
      await redis.del("scheduler:last_tick");
      const keys = await redis.keys("scheduler:fired:*");
      if (keys.length) await redis.del(...keys);
      const at = new Date("2026-12-21T06:00:20Z");
      await redis.set("scheduler:last_tick", String(at.getTime() - 60_000));
      const first = await schedulerTick({ prisma: app, redis, queues }, at);
      expect(first).toHaveLength(1);
      await redis.set("scheduler:last_tick", String(at.getTime() - 60_000));
      const again = await schedulerTick({ prisma: app, redis, queues }, at);
      expect(again).toHaveLength(0);
      const job = await queues.runs.getJob(`sync-${first[0]}`);
      expect(job?.data.organisationId).toBe(orgId);
      await queues.runs.obliterate({ force: true });
    } finally {
      await queues.close();
      redis.disconnect();
    }
  });
});

describe("retention and offboarding", () => {
  const DAY = 86400_000;
  it("purges finished runs and old audit events, keeps pending work", async () => {
    const now = new Date("2027-06-01T03:00:00Z");
    await owner.organisationSettings.update({ where: { organisationId: orgId }, data: { retention: { runDays: 90, auditDays: 365 } } });
    const old = new Date(now.getTime() - 120 * DAY);
    const done = await owner.syncRun.create({ data: { organisationId: orgId, trigger: "manual", status: "completed", createdAt: old } });
    const waiting = await owner.syncRun.create({ data: { organisationId: orgId, trigger: "manual", status: "awaiting_approval", createdAt: old } });
    const recent = await owner.syncRun.create({ data: { organisationId: orgId, trigger: "manual", status: "completed", createdAt: new Date(now.getTime() - 10 * DAY) } });
    await owner.auditEvent.create({ data: { organisationId: orgId, actorType: "system", action: "old.event", result: "success", at: new Date(now.getTime() - 400 * DAY) } });
    await owner.auditEvent.create({ data: { organisationId: orgId, actorType: "system", action: "new.event", result: "success", at: new Date(now.getTime() - 100 * DAY) } });

    const res = await applyRetention(app, orgId, now);
    expect(res).toMatchObject({ runs: 1, auditEvents: 1 });
    const ids = (await owner.syncRun.findMany({ where: { organisationId: orgId } })).map((r) => r.id);
    expect(ids).not.toContain(done.id);
    expect(ids).toEqual(expect.arrayContaining([waiting.id, recent.id]));
    const actions = (await owner.auditEvent.findMany({ where: { organisationId: orgId } })).map((a) => a.action);
    expect(actions).not.toContain("old.event");
    expect(actions).toEqual(expect.arrayContaining(["new.event", "audit.purge"]));
  });

  it("removes cached records deleted at the source after 30 days", async () => {
    await sync();
    const now = new Date(Date.now() + 40 * DAY);
    const recs = await owner.sourceRecord.findMany({ where: { organisationId: orgId }, take: 1 });
    expect(recs).toHaveLength(1);
    await owner.sourceRecord.update({ where: { id: recs[0]!.id }, data: { missingSince: new Date(now.getTime() - 31 * DAY) } });
    const before = await owner.sourceRecord.count({ where: { organisationId: orgId } });
    const res = await applyRetention(app, orgId, now);
    expect(res.sourceRecords).toBe(1);
    expect(await owner.sourceRecord.count({ where: { organisationId: orgId } })).toBe(before - 1);
  });

  it("keeps the audit log append-only outside the purge functions", async () => {
    await owner.auditEvent.create({ data: { organisationId: orgId, actorType: "system", action: "x", result: "success" } });
    await expect(owner.$executeRawUnsafe(`DELETE FROM audit_event`)).rejects.toThrow(/append-only/);
    await expect(app.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SELECT set_config('app.audit_purge', 'on', true), set_config('app.org_id', '${orgId}', true)`);
      await tx.$executeRawUnsafe(`DELETE FROM audit_event`);
    })).rejects.toThrow();
    await expect(app.$queryRaw`SELECT purge_audit_before(${orgId}::uuid, now() - interval '10 days')`).rejects.toThrow(/90 days/);
  });

  it("deletes a suspended organisation and all its data, never an active one", async () => {
    const org = await owner.organisation.findUniqueOrThrow({ where: { id: orgId } });
    await expect(owner.$queryRaw`SELECT platform_delete_organisation(${orgId}::uuid, ${org.slug})`).rejects.toThrow(/suspend/);
    await owner.organisation.update({ where: { id: orgId }, data: { status: "suspended" } });
    await expect(owner.$queryRaw`SELECT platform_delete_organisation(${orgId}::uuid, ${"wrong"})`).rejects.toThrow(/confirmation/);
    await owner.$queryRaw`SELECT platform_delete_organisation(${orgId}::uuid, ${org.slug})`;
    expect(await owner.organisation.count({ where: { id: orgId } })).toBe(0);
    expect(await owner.auditEvent.count({ where: { organisationId: orgId } })).toBe(0);
    expect(await owner.person.count({ where: { organisationId: orgId } })).toBe(0);
    await expect(app.$queryRaw`SELECT platform_delete_organisation(${orgId}::uuid, ${org.slug})`).rejects.toThrow(/permission denied/);
  });
});
