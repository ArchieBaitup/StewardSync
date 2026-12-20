import type { INestApplication } from "@nestjs/common";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { PrismaClient } from "@stewardsync/db";
import { WEB_ORIGIN, makeOrg, makeUser, ownerDb, resetDb, startApp } from "./helpers";

describe("API authorisation, tenant isolation and audit", () => {
  let owner: PrismaClient;
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let orgA: { id: string };
  let orgB: { id: string };
  let admin: { cookie: string; user: { id: string } };
  let auditor: { cookie: string; user: { id: string } };

  beforeAll(async () => {
    owner = ownerDb();
    app = await startApp();
    http = request(app.getHttpServer());
  });
  afterAll(async () => {
    await app.close();
    await owner.$disconnect();
  });

  beforeEach(async () => {
    await resetDb(owner);
    orgA = await makeOrg(owner, "a");
    orgB = await makeOrg(owner, "b");
    admin = await makeUser(owner, "admin");
    auditor = await makeUser(owner, "auditor");
    await owner.roleAssignment.createMany({
      data: [
        { organisationId: orgA.id, portalUserId: admin.user.id, role: "organisation_admin" },
        { organisationId: orgA.id, portalUserId: auditor.user.id, role: "read_only_auditor" },
        { organisationId: orgB.id, portalUserId: auditor.user.id, role: "read_only_auditor" },
      ],
    });
  });

  it("rejects requests without a valid session", async () => {
    await http.get(`/api/orgs/${orgA.id}`).expect(401);
    await http.get(`/api/orgs/${orgA.id}`).set("Cookie", "ss_session=not-a-real-session-token-xyz").expect(401);
    await http.get("/api/me").expect(401);
  });

  it("rejects expired sessions and disabled users", async () => {
    const expired = await makeUser(owner, "old", { expired: true });
    await http.get("/api/me").set("Cookie", expired.cookie).expect(401);
    const disabled = await makeUser(owner, "gone", { disabled: true });
    await http.get("/api/me").set("Cookie", disabled.cookie).expect(401);
  });

  it("lets a member read their organisation", async () => {
    const res = await http.get(`/api/orgs/${orgA.id}`).set("Cookie", admin.cookie).expect(200);
    expect(res.body).toMatchObject({ id: orgA.id, slug: "a" });
  });

  it("returns 404 for an organisation the caller has no role in", async () => {
    await http.get(`/api/orgs/${orgB.id}`).set("Cookie", admin.cookie).expect(404);
    await http.get(`/api/orgs/not-a-uuid`).set("Cookie", admin.cookie).expect(404);
  });

  it("forbids, and audits, actions outside the caller's role", async () => {
    await http.patch(`/api/orgs/${orgA.id}`).set("Origin", WEB_ORIGIN).set("Cookie", auditor.cookie).send({ name: "Hacked" }).expect(403);
    const org = await owner.organisation.findUniqueOrThrow({ where: { id: orgA.id } });
    expect(org.name).toBe("Org a");
    const events = await owner.auditEvent.findMany({ where: { organisationId: orgA.id } });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ action: "authz.denied", result: "denied", actorId: auditor.user.id });
  });

  it("updates the organisation and writes an audit event in the same transaction", async () => {
    const res = await http.patch(`/api/orgs/${orgA.id}`).set("Origin", WEB_ORIGIN).set("Cookie", admin.cookie).send({ name: "Kidz Klub Test" }).expect(200);
    expect(res.body.name).toBe("Kidz Klub Test");
    const events = await owner.auditEvent.findMany({ where: { organisationId: orgA.id } });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ action: "organisation.update", result: "success", targetId: orgA.id });
    expect(events[0]!.detail).toEqual({ before: { name: "Org a" }, after: { name: "Kidz Klub Test" } });
  });

  it("validates input", async () => {
    await http.patch(`/api/orgs/${orgA.id}`).set("Origin", WEB_ORIGIN).set("Cookie", admin.cookie).send({ name: "" }).expect(400);
    await http.patch(`/api/orgs/${orgA.id}`).set("Origin", WEB_ORIGIN).set("Cookie", admin.cookie).send({ name: "Fine", status: "suspended" }).expect(400);
  });

  it("shows each organisation only its own audit log", async () => {
    await http.patch(`/api/orgs/${orgA.id}`).set("Origin", WEB_ORIGIN).set("Cookie", admin.cookie).send({ name: "Renamed" }).expect(200);
    const a = await http.get(`/api/orgs/${orgA.id}/audit`).set("Cookie", auditor.cookie).expect(200);
    const b = await http.get(`/api/orgs/${orgB.id}/audit`).set("Cookie", auditor.cookie).expect(200);
    expect(a.body).toHaveLength(1);
    expect(b.body).toHaveLength(0);
  });

  it("lists only the caller's own memberships", async () => {
    const res = await http.get("/api/me").set("Cookie", admin.cookie).expect(200);
    expect(res.body.organisations).toEqual([{ id: orgA.id, name: "Org a", slug: "a", roles: ["organisation_admin"] }]);
    const res2 = await http.get("/api/me").set("Cookie", auditor.cookie).expect(200);
    expect(res2.body.organisations).toHaveLength(2);
  });

  it("hides suspended organisations from membership lists", async () => {
    await owner.organisation.update({ where: { id: orgB.id }, data: { status: "suspended" } });
    const res = await http.get("/api/me").set("Cookie", auditor.cookie).expect(200);
    expect(res.body.organisations.map((o: { id: string }) => o.id)).toEqual([orgA.id]);
  });

  it("rejects state-changing requests from other origins (CSRF)", async () => {
    await http.patch(`/api/orgs/${orgA.id}`).set("Cookie", admin.cookie).send({ name: "No origin" }).expect(403);
    await http
      .patch(`/api/orgs/${orgA.id}`)
      .set("Cookie", admin.cookie)
      .set("Origin", "https://evil.example")
      .send({ name: "Evil" })
      .expect(403);
    const org = await owner.organisation.findUniqueOrThrow({ where: { id: orgA.id } });
    expect(org.name).toBe("Org a");
  });

  it("reports readiness of database and redis", async () => {
    await http.get("/api/health/live").expect(200);
    const res = await http.get("/api/health/ready");
    expect(res.body.checks.database).toBe("ok");
  });
});
