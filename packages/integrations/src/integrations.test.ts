import { describe, expect, it } from "vitest";
import { ChurchSuiteClient } from "./churchsuite";
import { HttpClient } from "./http";
import { parseIcal, zonedToUtc } from "./ical";
import { M365Client } from "./m365";
import { validatePwshJob } from "./pwsh-jobs";
import { IntegrationError } from "./types";

type Call = { url: string; init?: RequestInit };
function mockFetch(routes: (url: string, init?: RequestInit) => Response | undefined) {
  const calls: Call[] = [];
  const f = async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    const r = routes(url, init);
    if (!r) return new Response(JSON.stringify({ error: "no route " + url }), { status: 404 });
    return r;
  };
  return { f, calls };
}
const json = (b: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json", ...headers } });
const noSleep = async () => {};

describe("HttpClient", () => {
  it("retries 429 using Retry-After, then succeeds", async () => {
    let n = 0;
    const slept: number[] = [];
    const http = new HttpClient({
      label: "Test",
      fetch: async () => (++n < 3 ? json({}, 429, { "retry-after": "2" }) : json({ ok: true })),
      sleep: async (ms) => void slept.push(ms),
    });
    expect(await http.json("https://x.test/")).toEqual({ ok: true });
    expect(slept).toEqual([2000, 2000]);
  });

  it("turns errors into administrator-friendly messages", async () => {
    const http = new HttpClient({ label: "Microsoft 365", fetch: async () => json({ error: { message: "Insufficient privileges" } }, 403), sleep: noSleep });
    await expect(http.json("https://x.test/")).rejects.toThrow(/Microsoft 365 refused this action: the connection is missing a permission \(Insufficient privileges\)/);
  });
});

describe("ChurchSuiteClient", () => {
  const creds = { kind: "charitysuite" as const, clientId: "id", clientSecret: "sec", writeEnabled: true };

  it("uses CharitySuite domains, paginates, and maps tag members", async () => {
    const { f, calls } = mockFetch((url) => {
      if (url === "https://login.charitysuite.com/oauth2/token") return json({ access_token: "t", expires_in: 3600 });
      if (url.startsWith("https://api.charitysuite.com/v2/addressbook/contacts?")) {
        const page = new URL(url).searchParams.get("page");
        return page === "1"
          ? json({ data: [{ id: 1, first_name: "Ann", last_name: "Lee", email: "ann@gmail.test", image: { lg: "https://cdn.charitysuite.com/a.jpg", uploaded_at: "2026-01-01T00:00:00Z" } }], pagination: { next_page: 2 } })
          : json({ data: [{ id: 2, first_name: "Bo", last_name: "Ng", email: "" }], pagination: { next_page: null } });
      }
      if (url.startsWith("https://api.charitysuite.com/v2/account/users?")) return json({ data: [{ id: 9, contact_id: 1, email: "ann@kk.test", ical_url: "https://kk.charitysuite.com/ical/x.ics" }], pagination: { next_page: null } });
      if (url.startsWith("https://api.charitysuite.com/v2/addressbook/tags?")) return json({ data: [{ id: 5, name: "Volunteers", is_smart: false }], pagination: { next_page: null } });
      if (url.startsWith("https://api.charitysuite.com/v2/addressbook/tag_resources?")) return json({ data: [{ person: { type: "contact", id: 1 }, tag_id: 5 }], pagination: { next_page: null } });
      return undefined;
    });
    const c = new ChurchSuiteClient(creds, { fetch: f, sleep: noSleep });
    const snap = await c.snapshot();
    expect(snap.contacts.map((x) => x.externalId)).toEqual(["1", "2"]);
    expect(snap.contacts[1]!.email).toBeNull();
    expect(snap.contacts[0]!.imageUploadedAt?.toISOString()).toBe("2026-01-01T00:00:00.000Z");
    expect(snap.users[0]).toMatchObject({ contactExternalId: "1", icalUrl: "https://kk.charitysuite.com/ical/x.ics" });
    expect(snap.tags[0]).toMatchObject({ name: "Volunteers", memberContactIds: ["1"] });
    const tokenCall = calls.find((c) => c.url.includes("oauth2/token"))!;
    expect(String(tokenCall.init?.body)).toContain("scope=account+addressbook.read+users.read+addressbook.write");
    expect(calls.filter((c) => c.url.includes("oauth2/token"))).toHaveLength(1);
  });

  it("saves the previous email as a note before changing it (D5)", async () => {
    const order: string[] = [];
    const { f } = mockFetch((url, init) => {
      if (url.includes("oauth2/token")) return json({ access_token: "t" });
      if (url.endsWith("/addressbook/contacts/7") && (!init?.method || init.method === "GET")) return json({ data: { id: 7, email: "personal@gmail.test" } });
      if (url.endsWith("/addressbook/contacts/7/notes") && init?.method === "POST") {
        order.push("note:" + JSON.parse(String(init.body)).content);
        return json({ data: { id: 1 } });
      }
      if (url.endsWith("/addressbook/contacts/7") && init?.method === "PUT") {
        order.push("put:" + JSON.parse(String(init.body)).email);
        return json({ data: { id: 7 } });
      }
      return undefined;
    });
    const c = new ChurchSuiteClient(creds, { fetch: f, sleep: noSleep });
    const r = await c.setContactEmailPreservingPrevious("7", "ann.lee@kk.test");
    expect(r).toEqual({ previous: "personal@gmail.test", changed: true });
    expect(order[0]).toContain("personal@gmail.test");
    expect(order[1]).toBe("put:ann.lee@kk.test");
  });

  it("does not change the email if the note fails", async () => {
    let put = false;
    const { f } = mockFetch((url, init) => {
      if (url.includes("oauth2/token")) return json({ access_token: "t" });
      if (url.endsWith("/notes")) return json({ message: "nope" }, 403);
      if (init?.method === "PUT") {
        put = true;
        return json({});
      }
      return json({ data: { id: 7, email: "p@gmail.test" } });
    });
    const c = new ChurchSuiteClient(creds, { fetch: f, sleep: noSleep });
    await expect(c.setContactEmailPreservingPrevious("7", "x@kk.test")).rejects.toBeInstanceOf(IntegrationError);
    expect(put).toBe(false);
  });

  it("refuses writes when write access is off", async () => {
    const c = new ChurchSuiteClient({ ...creds, writeEnabled: false }, { fetch: async () => json({}), sleep: noSleep });
    await expect(c.addTagMember("1", "2")).rejects.toThrow(/turned off/);
  });
});

describe("M365Client", () => {
  const tenant = "11111111-2222-3333-4444-555555555555";
  it("maps proxy addresses into primary and aliases, and skips guests", async () => {
    const { f } = mockFetch((url) => {
      if (url.includes("/oauth2/v2.0/token")) return json({ access_token: "t" });
      if (url.startsWith("https://graph.microsoft.com/v1.0/users?"))
        return json({
          value: [
            { id: "u1", userPrincipalName: "jsmith@org.org", proxyAddresses: ["SMTP:john.smith@org.org", "smtp:jsmith@org.org"], accountEnabled: true, assignedLicenses: [{ skuId: "sku" }] },
            { id: "g1", userPrincipalName: "guest#EXT#@org.org", userType: "Guest" },
          ],
        });
      return undefined;
    });
    const c = new M365Client({ clientId: "c", clientSecret: "s" }, tenant, { fetch: f, sleep: noSleep });
    const users = await c.users();
    expect(users).toHaveLength(1);
    expect(users[0]).toMatchObject({ username: "jsmith@org.org", primaryEmail: "john.smith@org.org", aliases: ["jsmith@org.org"], licences: ["sku"] });
  });

  it("treats an existing membership as success", async () => {
    const { f } = mockFetch((url) => {
      if (url.includes("token")) return json({ access_token: "t" });
      if (url.endsWith("/members/$ref")) return json({ error: { message: "One or more added object references already exist" } }, 400);
      return undefined;
    });
    const c = new M365Client({ clientId: "c", clientSecret: "s" }, tenant, { fetch: f, sleep: noSleep });
    await expect(c.addGroupMember("g", "u")).resolves.toBeUndefined();
  });

  it("rejects an invalid tenant id", () => {
    expect(() => new M365Client({ clientId: "c", clientSecret: "s" }, "evil.com/../")).toThrow();
  });
});

describe("iCal", () => {
  it("parses events, recurrence instances, cancellations and London time", () => {
    const ics = [
      "BEGIN:VCALENDAR",
      "BEGIN:VEVENT",
      "UID:rota-1",
      "DTSTART;TZID=Europe/London:20260704T100000",
      "DTEND;TZID=Europe/London:20260704T120000",
      "SUMMARY:Kids club\\, setup",
      "END:VEVENT",
      "BEGIN:VEVENT",
      "UID:rota-2",
      "RECURRENCE-ID:20260110T090000Z",
      "DTSTART:20260110T090000Z",
      "DTEND:20260110T100000Z",
      "STATUS:CANCELLED",
      "SUMMARY:Long sum",
      " mary",
      "END:VEVENT",
      "BEGIN:VEVENT",
      "UID:day",
      "DTSTART;VALUE=DATE:20261225",
      "SUMMARY:Closed",
      "END:VEVENT",
      "END:VCALENDAR",
    ].join("\r\n");
    const ev = parseIcal(ics);
    expect(ev[0]).toMatchObject({ key: "rota-1", summary: "Kids club, setup", start: "2026-07-04T09:00:00Z", end: "2026-07-04T11:00:00Z" });
    expect(ev[1]).toMatchObject({ key: "rota-2#20260110T090000Z", cancelled: true, summary: "Long summary" });
    expect(ev[2]).toMatchObject({ allDay: true, start: "2026-12-25T00:00:00Z" });
  });

  it("handles GMT in winter", () => {
    expect(zonedToUtc("2026-01-10T10:00:00", "Europe/London")).toBe("2026-01-10T10:00:00Z");
  });
});

describe("PowerShell job validation", () => {
  const tenantId = "11111111-2222-3333-4444-555555555555";
  it("accepts valid jobs and rejects injection attempts", () => {
    expect(() => validatePwshJob({ type: "exo.addAlias", tenantId, organization: "kk.onmicrosoft.com", identity: "a@b.org", address: "x@b.org" })).not.toThrow();
    expect(() => validatePwshJob({ type: "exo.addAlias", tenantId, organization: "kk.onmicrosoft.com", identity: "a@b.org; Remove-Mailbox", address: "x@b.org" })).toThrow();
    expect(() => validatePwshJob({ type: "exo.addAlias", tenantId, organization: "evil.com", identity: "a@b.org", address: "x@b.org" })).toThrow();
    expect(() => validatePwshJob({ type: "spo.requestPersonalSite", tenantId, organization: "kk.onmicrosoft.com", sharepointAdminUrl: "https://evil.com", userPrincipalNames: ["a@b.org"] })).toThrow();
  });
});
