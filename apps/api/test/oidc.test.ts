import type { INestApplication } from "@nestjs/common";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { PrismaClient } from "@stewardsync/db";
import { safeReturnTo } from "../src/auth/auth.controller";
import { identityFromClaims } from "../src/auth/oidc/providers";
import { WEB_ORIGIN, makeOrg, ownerDb, resetDb, startApp } from "./helpers";
import { MockOidcProvider } from "./mock-oidc";

function cookieValue(setCookie: string[] | string | undefined, name: string): string | undefined {
  const list = Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [];
  const hit = list.find((c) => c.startsWith(`${name}=`) && !c.startsWith(`${name}=;`));
  return hit?.split(";")[0];
}

describe("OIDC sign-in", () => {
  const idp = new MockOidcProvider();
  let owner: PrismaClient;
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let org: { id: string };

  beforeAll(async () => {
    await idp.start();
    owner = ownerDb();
    app = await startApp({
      OIDC_DEV_ISSUER: idp.issuer,
      OIDC_DEV_CLIENT_ID: idp.clientId,
      OIDC_DEV_CLIENT_SECRET: idp.clientSecret,
    });
    http = request(app.getHttpServer());
  });
  afterAll(async () => {
    await app.close();
    await owner.$disconnect();
    await idp.stop();
  });
  beforeEach(async () => {
    await resetDb(owner);
    org = await makeOrg(owner, "kk");
  });

  async function invite(email: string, opts: { expired?: boolean } = {}) {
    await owner.portalInvite.create({
      data: {
        organisationId: org.id,
        idp: "dev",
        email,
        role: "organisation_admin",
        expiresAt: new Date(Date.now() + (opts.expired ? -1 : 1) * 86400_000),
      },
    });
  }

  /** Drive the full browser flow: login -> provider -> callback. */
  async function signIn(claims: Record<string, unknown>, opts: { returnTo?: string; tamperState?: boolean } = {}) {
    idp.setNextClaims(claims);
    const start = await http.get(`/api/auth/dev/login`).query(opts.returnTo ? { returnTo: opts.returnTo } : {}).expect(302);
    const loginCookie = cookieValue(start.headers["set-cookie"], "ss_oidc");
    expect(loginCookie).toBeDefined();
    const authorize = await fetch(start.headers.location!, { redirect: "manual" });
    expect(authorize.status).toBe(302);
    const cb = new URL(authorize.headers.get("location")!);
    if (opts.tamperState) cb.searchParams.set("state", "tampered");
    const done = await http.get(cb.pathname + cb.search).set("Cookie", loginCookie!).expect(302);
    return { location: done.headers.location as string, session: cookieValue(done.headers["set-cookie"], "ss_session") };
  }

  it("lists configured providers", async () => {
    const res = await http.get("/api/auth/providers").expect(200);
    expect(res.body).toEqual([{ id: "dev", label: "Development sign-in" }]);
  });

  it("admits an invited user, grants the invited role and audits it", async () => {
    await invite("volunteer.lead@kidzklub.test");
    const r = await signIn({ sub: "u-1", email: "Volunteer.Lead@kidzklub.test", email_verified: true, name: "Lead" }, { returnTo: "/people" });
    expect(r.location).toBe(`${WEB_ORIGIN}/people`);
    expect(r.session).toBeDefined();

    const me = await http.get("/api/me").set("Cookie", r.session!).expect(200);
    expect(me.body).toMatchObject({ email: "volunteer.lead@kidzklub.test", displayName: "Lead" });
    expect(me.body.organisations).toEqual([{ id: org.id, name: "Org kk", slug: "kk", roles: ["organisation_admin"] }]);

    const inv = await owner.portalInvite.findFirstOrThrow();
    expect(inv.acceptedAt).not.toBeNull();
    const events = await owner.auditEvent.findMany();
    expect(events.map((e) => e.action)).toEqual(["portal_user.invite_accepted"]);
  });

  it("lets a returning user sign in without an invite", async () => {
    await invite("a@kidzklub.test");
    await signIn({ sub: "u-2", email: "a@kidzklub.test", email_verified: true });
    const again = await signIn({ sub: "u-2", email: "a@kidzklub.test", email_verified: true, name: "Renamed" });
    expect(again.session).toBeDefined();
    expect(await owner.portalUser.count()).toBe(1);
    expect((await owner.portalUser.findFirstOrThrow()).displayName).toBe("Renamed");
  });

  it("refuses people who were not invited, and creates nothing", async () => {
    const r = await signIn({ sub: "stranger", email: "stranger@example.test", email_verified: true });
    expect(r.location).toBe(`${WEB_ORIGIN}/sign-in?error=not_invited`);
    expect(r.session).toBeUndefined();
    expect(await owner.portalUser.count()).toBe(0);
  });

  it("does not match invites on an unverified email", async () => {
    await invite("victim@kidzklub.test");
    const r = await signIn({ sub: "attacker", email: "victim@kidzklub.test", email_verified: false });
    expect(r.location).toContain("error=not_invited");
    expect((await owner.portalInvite.findFirstOrThrow()).acceptedAt).toBeNull();
  });

  it("ignores expired and already-used invites", async () => {
    await invite("late@kidzklub.test", { expired: true });
    expect((await signIn({ sub: "late", email: "late@kidzklub.test", email_verified: true })).location).toContain("not_invited");

    await invite("once@kidzklub.test");
    await signIn({ sub: "first", email: "once@kidzklub.test", email_verified: true });
    const second = await signIn({ sub: "second", email: "once@kidzklub.test", email_verified: true });
    expect(second.location).toContain("not_invited");
  });

  it("refuses disabled users", async () => {
    await invite("d@kidzklub.test");
    await signIn({ sub: "d", email: "d@kidzklub.test", email_verified: true });
    await owner.portalUser.updateMany({ data: { disabled: true } });
    const r = await signIn({ sub: "d", email: "d@kidzklub.test", email_verified: true });
    expect(r.location).toContain("error=disabled");
  });

  it("rejects a callback whose state does not match", async () => {
    await invite("s@kidzklub.test");
    const r = await signIn({ sub: "s", email: "s@kidzklub.test", email_verified: true }, { tamperState: true });
    expect(r.location).toBe(`${WEB_ORIGIN}/sign-in?error=failed`);
    expect(r.session).toBeUndefined();
  });

  it("rejects a callback without the login cookie", async () => {
    const res = await http.get("/api/auth/dev/callback?code=x&state=y").expect(302);
    expect(res.headers.location).toBe(`${WEB_ORIGIN}/sign-in?error=expired`);
  });

  it("returns 404 for unknown providers", async () => {
    await http.get("/api/auth/nope/login").expect(404);
  });

  it("signs out by deleting the session", async () => {
    await invite("o@kidzklub.test");
    const r = await signIn({ sub: "o", email: "o@kidzklub.test", email_verified: true });
    await http.post("/api/auth/logout").set("Cookie", r.session!).set("Origin", WEB_ORIGIN).expect(204);
    await http.get("/api/me").set("Cookie", r.session!).expect(401);
    expect(await owner.portalSession.count()).toBe(0);
  });

  it("sets an httpOnly, SameSite=Lax session cookie", async () => {
    await invite("c@kidzklub.test");
    idp.setNextClaims({ sub: "c", email: "c@kidzklub.test", email_verified: true });
    const start = await http.get(`/api/auth/dev/login`).expect(302);
    const authorize = await fetch(start.headers.location!, { redirect: "manual" });
    const cb = new URL(authorize.headers.get("location")!);
    const done = await http.get(cb.pathname + cb.search).set("Cookie", cookieValue(start.headers["set-cookie"], "ss_oidc")!);
    const raw = (done.headers["set-cookie"] as unknown as string[]).find((c) => c.startsWith("ss_session="))!;
    expect(raw).toMatch(/HttpOnly/i);
    expect(raw).toMatch(/SameSite=Lax/i);
  });
});

describe("sign-in helpers", () => {
  it("only allows same-site relative return paths", () => {
    expect(safeReturnTo("/people?x=1")).toBe("/people?x=1");
    expect(safeReturnTo("//evil.example")).toBe("/");
    expect(safeReturnTo("https://evil.example")).toBe("/");
    expect(safeReturnTo("/\\evil.example")).toBe("/");
    expect(safeReturnTo(undefined)).toBe("/");
  });

  it("keys Entra users on tenant and object id, and matches invites on UPN", () => {
    const id = identityFromClaims("entra", {
      tid: "t-1",
      oid: "o-1",
      sub: "pairwise",
      preferred_username: "J.Smith@Org.org",
      email: "unverified@elsewhere.test",
      name: "J Smith",
    });
    expect(id).toMatchObject({ subject: "t-1:o-1", email: "j.smith@org.org", displayName: "J Smith" });
    expect(() => identityFromClaims("entra", { sub: "x" })).toThrow();
  });

  it("drops unverified Google emails", () => {
    expect(identityFromClaims("google", { sub: "g", email: "a@b.test", email_verified: false }).email).toBeNull();
  });
});
