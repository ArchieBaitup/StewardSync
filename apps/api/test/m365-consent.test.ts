import type { INestApplication } from "@nestjs/common";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { PrismaClient } from "@stewardsync/db";
import { WEB_ORIGIN, makeOrg, makeUser, ownerDb, resetDb, startApp } from "./helpers";
import { MockOidcProvider } from "./mock-oidc";

const TENANT = "aaaabbbb-0000-cccc-1111-dddd2222eeee";
const OTHER = "99999999-0000-cccc-1111-dddd2222eeee";

function cookieValue(setCookie: string[] | string | undefined, name: string): string | undefined {
  const list = Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [];
  const hit = list.find((c) => c.startsWith(`${name}=`) && !c.startsWith(`${name}=;`));
  return hit?.split(";")[0];
}

describe("Microsoft 365 admin consent links", () => {
  const idp = new MockOidcProvider();
  let owner: PrismaClient;
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let org: { id: string };
  let admin: { cookie: string; user: { id: string } };

  beforeAll(async () => {
    await idp.start();
    owner = ownerDb();
    app = await startApp({ M365_APP_CLIENT_ID: idp.clientId, M365_APP_CLIENT_SECRET: idp.clientSecret, M365_CONSENT_ISSUER: idp.issuer, M365_LOGIN_BASE: "https://login.example.test" });
    http = request(app.getHttpServer());
  });
  afterAll(async () => {
    await app.close();
    await resetDb(owner);
    await owner.$disconnect();
    await idp.stop();
  });
  beforeEach(async () => {
    await resetDb(owner);
    org = await makeOrg(owner, "kk");
    admin = await makeUser(owner, "admin");
    await owner.roleAssignment.create({ data: { organisationId: org.id, portalUserId: admin.user.id, role: "organisation_admin" } });
  });

  async function newLink() {
    const r = await http.post(`/api/orgs/${org.id}/integrations/m365/consent-links`).set("Cookie", admin.cookie).set("Origin", WEB_ORIGIN).send({ note: "For Kidz Klub IT" }).expect(201);
    return new URL(r.body.url).searchParams.get("t")!;
  }

  /** Link -> Microsoft sign-in -> admin consent redirect -> callback. */
  async function consent(token: string, opts: { tid?: string; returnedTenant?: string; decline?: boolean } = {}) {
    idp.setNextClaims({ sub: "s1", tid: opts.tid ?? TENANT, oid: "o1", preferred_username: "it.admin@kidzklub.test" });
    const start = await http.get("/api/connect/m365/start").query({ link: token }).expect(302);
    let cookie = cookieValue(start.headers["set-cookie"], "ss_m365c")!;
    const authorize = await fetch(start.headers.location!, { redirect: "manual" });
    const cb = new URL(authorize.headers.get("location")!);
    const signedIn = await http.get(cb.pathname + cb.search).set("Cookie", cookie).expect(302);
    const consentUrl = new URL(signedIn.headers.location);
    expect(consentUrl.origin).toBe("https://login.example.test");
    expect(consentUrl.pathname).toBe(`/${opts.tid ?? TENANT}/v2.0/adminconsent`);
    expect(consentUrl.searchParams.get("scope")).toBe("https://graph.microsoft.com/.default");
    cookie = cookieValue(signedIn.headers["set-cookie"], "ss_m365c")!;
    const back = opts.decline
      ? { admin_consent: "True", error: "access_denied", state: consentUrl.searchParams.get("state")! }
      : { admin_consent: "True", tenant: opts.returnedTenant ?? opts.tid ?? TENANT, state: consentUrl.searchParams.get("state")! };
    const done = await http.get("/api/connect/m365/callback").query(back).set("Cookie", cookie).expect(303);
    return new URL(done.headers.location);
  }

  it("describes a link publicly without exposing anything else", async () => {
    const token = await newLink();
    const r = await http.get(`/api/connect/m365/link/${encodeURIComponent(token)}`).expect(200);
    expect(r.body.organisation).toBe("Org kk");
    expect(r.body.permissions.core).toContain("User.ReadWrite.All");
    await http.get(`/api/connect/m365/link/${org.id}.not-the-secret`).expect(404);
    const stored = await owner.m365ConsentLink.findFirstOrThrow();
    expect(stored.tokenHash).not.toContain(token.split(".")[1]);
  });

  it("connects the tenant the admin signed in to, once", async () => {
    const token = await newLink();
    const done = await consent(token);
    expect(done.pathname).toBe("/connect/microsoft/done");
    expect(done.searchParams.get("status")).toMatch(/^connected/);
    const conn = await owner.cloudConnection.findFirstOrThrow({ where: { organisationId: org.id, kind: "m365" } });
    expect(conn.tenantRef).toBe(TENANT);
    const link = await owner.m365ConsentLink.findFirstOrThrow();
    expect(link.usedBy).toBe("it.admin@kidzklub.test");
    const audit = await owner.auditEvent.findFirstOrThrow({ where: { action: "integration.m365.consented" } });
    expect(audit.detail).toMatchObject({ tenant: TENANT, consentedBy: "it.admin@kidzklub.test", via: "link" });
    // Single use.
    await http.get(`/api/connect/m365/link/${encodeURIComponent(token)}`).expect(404);
  });

  it("refuses a forged tenant on the way back", async () => {
    const done = await consent(await newLink(), { returnedTenant: OTHER });
    expect(done.searchParams.get("status")).toBe("mismatch");
    expect(await owner.cloudConnection.count()).toBe(0);
  });

  it("reports a declined consent", async () => {
    const done = await consent(await newLink(), { decline: true });
    expect(done.searchParams.get("status")).toBe("declined");
  });

  it("won't attach a tenant that already belongs to another organisation", async () => {
    const other = await makeOrg(owner, "other");
    await owner.cloudConnection.create({ data: { organisationId: other.id, kind: "m365", tenantRef: TENANT } });
    const done = await consent(await newLink());
    expect(done.searchParams.get("status")).toBe("taken");
    expect(await owner.cloudConnection.count({ where: { organisationId: org.id } })).toBe(0);
  });

  it("revoked links stop working, and platform owners can issue links", async () => {
    const token = await newLink();
    const link = await owner.m365ConsentLink.findFirstOrThrow();
    await http.delete(`/api/orgs/${org.id}/integrations/m365/consent-links/${link.id}`).set("Cookie", admin.cookie).set("Origin", WEB_ORIGIN).expect(200);
    const start = await http.get("/api/connect/m365/start").query({ link: token }).expect(303);
    expect(start.headers.location).toContain("status=expired");

    await http.post(`/api/platform/organisations/${org.id}/m365-consent-link`).set("Cookie", admin.cookie).set("Origin", WEB_ORIGIN).send({}).expect(403);
    const staff = await makeUser(owner, "owner");
    await owner.portalUser.update({ where: { id: staff.user.id }, data: { isPlatformOwner: true } });
    const r = await http.post(`/api/platform/organisations/${org.id}/m365-consent-link`).set("Cookie", staff.cookie).set("Origin", WEB_ORIGIN).send({ days: 14 }).expect(201);
    expect(r.body.url).toContain(`${WEB_ORIGIN}/connect/microsoft?t=${org.id}.`);
  });

  it("the portal button uses the same verified flow", async () => {
    const r = await http.get(`/api/orgs/${org.id}/integrations/m365/consent-url`).set("Cookie", admin.cookie).expect(200);
    expect(r.body.url).toContain("/api/connect/m365/start?ticket=");
  });
});
