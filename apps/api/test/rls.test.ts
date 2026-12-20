import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createPrismaClient, withTenant, type PrismaClient } from "@stewardsync/db";
import { APP_URL, makeOrg, makeUser, ownerDb, resetDb } from "./helpers";

describe("Postgres Row-Level Security", () => {
  let owner: PrismaClient;
  let app: PrismaClient;
  let orgA: { id: string };
  let orgB: { id: string };

  beforeAll(() => {
    owner = ownerDb();
    app = createPrismaClient(APP_URL);
  });
  afterAll(async () => {
    await owner.$disconnect();
    await app.$disconnect();
  });

  beforeEach(async () => {
    await resetDb(owner);
    orgA = await makeOrg(owner, "a");
    orgB = await makeOrg(owner, "b");
    const { user } = await makeUser(owner, "alice");
    await owner.roleAssignment.create({ data: { organisationId: orgA.id, portalUserId: user.id, role: "organisation_admin" } });
    await owner.roleAssignment.create({ data: { organisationId: orgB.id, portalUserId: user.id, role: "read_only_auditor" } });
  });

  it("returns no tenant rows when no organisation is set", async () => {
    expect(await app.organisation.count()).toBe(0);
    expect(await app.roleAssignment.count()).toBe(0);
  });

  it("returns only the current organisation's rows", async () => {
    const rows = await withTenant(app, orgA.id, (tx) => tx.roleAssignment.findMany());
    expect(rows).toHaveLength(1);
    expect(rows[0]!.organisationId).toBe(orgA.id);
    const orgs = await withTenant(app, orgA.id, (tx) => tx.organisation.findMany());
    expect(orgs.map((o) => o.id)).toEqual([orgA.id]);
  });

  it("rejects writes into another organisation", async () => {
    await expect(
      withTenant(app, orgA.id, (tx) =>
        tx.auditEvent.create({ data: { organisationId: orgB.id, actorType: "system", action: "x", result: "success" } }),
      ),
    ).rejects.toThrow();
  });

  it("does not leak the tenant setting to the next transaction", async () => {
    await withTenant(app, orgA.id, (tx) => tx.organisation.count());
    expect(await app.organisation.count()).toBe(0);
  });

  it("keeps audit events append-only", async () => {
    await withTenant(app, orgA.id, (tx) =>
      tx.auditEvent.create({ data: { organisationId: orgA.id, actorType: "system", action: "x", result: "success" } }),
    );
    await expect(
      withTenant(app, orgA.id, (tx) => tx.auditEvent.updateMany({ data: { action: "tampered" } })),
    ).rejects.toThrow();
    await expect(withTenant(app, orgA.id, (tx) => tx.auditEvent.deleteMany())).rejects.toThrow();
    // Even the owner cannot rewrite history.
    await expect(owner.auditEvent.updateMany({ data: { action: "tampered" } })).rejects.toThrow();
  });

  it("does not let the app role create organisations", async () => {
    await expect(app.organisation.create({ data: { name: "x", slug: "x" } })).rejects.toThrow();
  });

  it("rejects a non-UUID organisation id before touching the database", async () => {
    await expect(withTenant(app, "' OR 1=1 --", (tx) => tx.organisation.count())).rejects.toThrow(/UUID/);
  });
});
