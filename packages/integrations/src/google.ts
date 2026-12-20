import { SignJWT, importPKCS8 } from "jose";
import { HttpClient, TokenCache, type FetchLike } from "./http";
import type { CalendarEventInput } from "./m365";
import { IntegrationError, type CloudGroupData, type CloudSnapshot, type CloudUser, type LicenceSku, type NewCloudUser } from "./types";

/**
 * Google Workspace via a StewardSync service account with domain-wide
 * delegation. Each customer authorises the service account's client id for
 * GOOGLE_SCOPES in their Admin console and names an admin account (with a
 * custom admin role, not Super Admin) for us to act as.
 */
export interface GoogleServiceAccount {
  client_email: string;
  private_key: string;
  client_id?: string;
}

export const GOOGLE_SCOPES = [
  "https://www.googleapis.com/auth/admin.directory.user",
  "https://www.googleapis.com/auth/admin.directory.group",
  "https://www.googleapis.com/auth/admin.directory.group.member",
  "https://www.googleapis.com/auth/admin.directory.orgunit.readonly",
  "https://www.googleapis.com/auth/admin.directory.user.security",
  "https://www.googleapis.com/auth/apps.licensing",
];
export const GOOGLE_CALENDAR_SCOPE = "https://www.googleapis.com/auth/calendar";

const DIR = "https://admin.googleapis.com/admin/directory/v1";
const LIC = "https://licensing.googleapis.com/apps/licensing/v1";

/** Licence products StewardSync can manage (Workspace editions). */
export const GOOGLE_LICENCE_PRODUCT = "Google-Apps";

type Raw = Record<string, any>;

export class GoogleClient {
  private readonly http: HttpClient;
  private readonly tokens = new Map<string, TokenCache>();
  readonly label = "Google Workspace";

  constructor(
    private readonly sa: GoogleServiceAccount,
    readonly adminEmail: string,
    readonly customerId: string = "my_customer",
    opts: { fetch?: FetchLike; sleep?: (ms: number) => Promise<void> } = {},
  ) {
    this.http = new HttpClient({ label: this.label, ...opts });
  }

  private tokenFor(subject: string, scopes: string[]): Promise<string> {
    const key = `${subject}|${scopes.join(" ")}`;
    let cache = this.tokens.get(key);
    if (!cache) {
      cache = new TokenCache(async () => {
        const pk = await importPKCS8(this.sa.private_key, "RS256");
        const assertion = await new SignJWT({ scope: scopes.join(" ") })
          .setProtectedHeader({ alg: "RS256", typ: "JWT" })
          .setIssuer(this.sa.client_email)
          .setSubject(subject)
          .setAudience("https://oauth2.googleapis.com/token")
          .setIssuedAt()
          .setExpirationTime("55m")
          .sign(pk);
        return this.http.json("https://oauth2.googleapis.com/token", {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }).toString(),
        });
      });
      this.tokens.set(key, cache);
    }
    return cache.get();
  }

  private async req<T>(url: string, init: RequestInit = {}, subject = this.adminEmail, scopes = GOOGLE_SCOPES): Promise<T> {
    const headers = new Headers(init.headers);
    headers.set("authorization", `Bearer ${await this.tokenFor(subject, scopes)}`);
    return this.http.json<T>(url, { ...init, headers });
  }

  private async pages<T>(url: string, field: string): Promise<T[]> {
    const out: T[] = [];
    let token: string | undefined;
    do {
      const u = new URL(url);
      if (token) u.searchParams.set("pageToken", token);
      const res = await this.req<Raw>(u.href);
      out.push(...((res[field] as T[]) ?? []));
      token = res.nextPageToken;
    } while (token);
    return out;
  }

  async testConnection(): Promise<{ domains: string[] }> {
    const d = await this.req<Raw>(`${DIR}/customer/${encodeURIComponent(this.customerId)}/domains`);
    await this.req(`${DIR}/users?customer=${encodeURIComponent(this.customerId)}&maxResults=1`);
    return { domains: (d.domains ?? []).map((x: Raw) => x.domainName) };
  }

  async snapshot(): Promise<CloudSnapshot> {
    const users = await this.users();
    const groups = await this.groups();
    const licences = await this.licenceAssignments().catch(() => null);
    if (licences) for (const u of users) u.licences = licences.get(u.primaryEmail?.toLowerCase() ?? "") ?? [];
    return { provider: "google", users, groups, skus: [], fetchedAt: new Date(), complete: true };
  }

  async users(): Promise<CloudUser[]> {
    const rows = await this.pages<Raw>(`${DIR}/users?customer=${encodeURIComponent(this.customerId)}&maxResults=500&projection=full`, "users");
    return rows.map(mapUser);
  }

  async groups(): Promise<CloudGroupData[]> {
    const rows = await this.pages<Raw>(`${DIR}/groups?customer=${encodeURIComponent(this.customerId)}&maxResults=200`, "groups");
    const out: CloudGroupData[] = [];
    for (const g of rows) {
      const members = await this.pages<Raw>(`${DIR}/groups/${encodeURIComponent(g.id)}/members?maxResults=200`, "members");
      out.push({
        provider: "google",
        externalId: g.id,
        name: g.name,
        email: g.email,
        groupType: "google",
        isDynamic: false,
        memberIds: members.filter((m) => m.type === "USER").map((m) => m.id),
      });
    }
    return out;
  }

  /** sku id -> assigned user emails, for the Workspace product. */
  async licenceAssignments(): Promise<Map<string, string[]>> {
    const rows = await this.pages<Raw>(`${LIC}/product/${GOOGLE_LICENCE_PRODUCT}/users?customerId=${encodeURIComponent(this.domainOrCustomer())}&maxResults=1000`, "items");
    const byUser = new Map<string, string[]>();
    for (const r of rows) {
      const k = String(r.userId).toLowerCase();
      byUser.set(k, [...(byUser.get(k) ?? []), r.skuId]);
    }
    return byUser;
  }

  async licenceSkus(skuIds: string[]): Promise<LicenceSku[]> {
    return skuIds.map((s) => ({ skuId: s, name: s, total: null, consumed: null }));
  }

  private domainOrCustomer(): string {
    return this.customerId === "my_customer" ? this.adminEmail.split("@")[1]! : this.customerId;
  }

  async createUser(u: NewCloudUser): Promise<CloudUser> {
    const r = await this.req<Raw>(`${DIR}/users`, {
      method: "POST",
      body: JSON.stringify({
        primaryEmail: u.username,
        name: { givenName: u.givenName, familyName: u.surname },
        password: u.initialPassword,
        changePasswordAtNextLogin: true,
        ...(u.orgUnitPath ? { orgUnitPath: u.orgUnitPath } : {}),
      }),
    });
    return mapUser(r);
  }

  async updateUser(id: string, patch: Partial<{ givenName: string; surname: string; orgUnitPath: string }>): Promise<void> {
    const body: Raw = {};
    if (patch.givenName !== undefined || patch.surname !== undefined) {
      body.name = { ...(patch.givenName !== undefined ? { givenName: patch.givenName } : {}), ...(patch.surname !== undefined ? { familyName: patch.surname } : {}) };
    }
    if (patch.orgUnitPath) body.orgUnitPath = patch.orgUnitPath;
    if (Object.keys(body).length === 0) return;
    await this.req(`${DIR}/users/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(body) });
  }

  async setEnabled(id: string, enabled: boolean): Promise<void> {
    await this.req(`${DIR}/users/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify({ suspended: !enabled }) });
  }

  async addAlias(id: string, alias: string): Promise<void> {
    try {
      await this.req(`${DIR}/users/${encodeURIComponent(id)}/aliases`, { method: "POST", body: JSON.stringify({ alias }) });
    } catch (err) {
      if (err instanceof IntegrationError && err.status === 409) return;
      throw err;
    }
  }

  async removeAlias(id: string, alias: string): Promise<void> {
    try {
      await this.req(`${DIR}/users/${encodeURIComponent(id)}/aliases/${encodeURIComponent(alias)}`, { method: "DELETE" });
    } catch (err) {
      if (err instanceof IntegrationError && err.status === 404) return;
      throw err;
    }
  }

  async setPhoto(id: string, bytes: Uint8Array, contentType: string): Promise<void> {
    const mimeType = contentType.includes("png") ? "PNG" : "JPEG";
    await this.req(`${DIR}/users/${encodeURIComponent(id)}/photos/thumbnail`, {
      method: "PUT",
      body: JSON.stringify({ photoData: Buffer.from(bytes).toString("base64url"), mimeType }),
    });
  }

  async addGroupMember(groupId: string, userId: string): Promise<void> {
    try {
      await this.req(`${DIR}/groups/${encodeURIComponent(groupId)}/members`, { method: "POST", body: JSON.stringify({ id: userId, role: "MEMBER" }) });
    } catch (err) {
      if (err instanceof IntegrationError && err.status === 409) return;
      throw err;
    }
  }

  async removeGroupMember(groupId: string, userId: string): Promise<void> {
    try {
      await this.req(`${DIR}/groups/${encodeURIComponent(groupId)}/members/${encodeURIComponent(userId)}`, { method: "DELETE" });
    } catch (err) {
      if (err instanceof IntegrationError && err.status === 404) return;
      throw err;
    }
  }

  async createGroup(name: string, email: string): Promise<CloudGroupData> {
    const g = await this.req<Raw>(`${DIR}/groups`, { method: "POST", body: JSON.stringify({ name, email }) });
    return { provider: "google", externalId: g.id, name: g.name, email: g.email, groupType: "google", isDynamic: false, memberIds: [] };
  }

  async assignLicence(userEmail: string, skuId: string): Promise<void> {
    try {
      await this.req(`${LIC}/product/${GOOGLE_LICENCE_PRODUCT}/sku/${encodeURIComponent(skuId)}/user`, { method: "POST", body: JSON.stringify({ userId: userEmail }) });
    } catch (err) {
      if (err instanceof IntegrationError && err.status === 409) return;
      throw err;
    }
  }

  async removeLicence(userEmail: string, skuId: string): Promise<void> {
    try {
      await this.req(`${LIC}/product/${GOOGLE_LICENCE_PRODUCT}/sku/${encodeURIComponent(skuId)}/user/${encodeURIComponent(userEmail)}`, { method: "DELETE" });
    } catch (err) {
      if (err instanceof IntegrationError && err.status === 404) return;
      throw err;
    }
  }

  async resetPassword(id: string, temporaryPassword: string): Promise<void> {
    await this.req(`${DIR}/users/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify({ password: temporaryPassword, changePasswordAtNextLogin: true }),
    });
  }

  async signOut(id: string): Promise<void> {
    await this.req(`${DIR}/users/${encodeURIComponent(id)}/signOut`, { method: "POST" });
  }

  async turnOff2sv(id: string): Promise<void> {
    await this.req(`${DIR}/users/${encodeURIComponent(id)}/twoStepVerification/turnOff`, { method: "POST" });
  }

  async generateBackupCodes(id: string): Promise<string[]> {
    await this.req(`${DIR}/users/${encodeURIComponent(id)}/verificationCodes/generate`, { method: "POST" });
    const r = await this.req<Raw>(`${DIR}/users/${encodeURIComponent(id)}/verificationCodes`);
    return (r.items ?? []).map((c: Raw) => c.verificationCode);
  }

  // Calendar import, acting as the user (needs the calendar scope in DWD).
  async ensureCalendar(userEmail: string, name: string, existingId?: string | null): Promise<string> {
    const scopes = [GOOGLE_CALENDAR_SCOPE];
    if (existingId) {
      try {
        await this.req(`https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(existingId)}`, {}, userEmail, scopes);
        return existingId;
      } catch (err) {
        if (!(err instanceof IntegrationError && err.status === 404)) throw err;
      }
    }
    const c = await this.req<Raw>("https://www.googleapis.com/calendar/v3/calendars", { method: "POST", body: JSON.stringify({ summary: name }) }, userEmail, scopes);
    return c.id;
  }

  async upsertEvent(userEmail: string, calendarId: string, eventId: string | null, ev: CalendarEventInput): Promise<string> {
    const scopes = [GOOGLE_CALENDAR_SCOPE];
    const base = `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events`;
    const body = {
      iCalUID: ev.uid,
      summary: ev.summary,
      description: ev.description ?? "",
      location: ev.location ?? "",
      start: ev.allDay ? { date: ev.start.slice(0, 10) } : { dateTime: ev.start },
      end: ev.allDay ? { date: ev.end.slice(0, 10) } : { dateTime: ev.end },
    };
    if (eventId) {
      try {
        await this.req(`${base}/${encodeURIComponent(eventId)}`, { method: "PUT", body: JSON.stringify(body) }, userEmail, scopes);
        return eventId;
      } catch (err) {
        if (!(err instanceof IntegrationError && err.status === 404)) throw err;
      }
    }
    const r = await this.req<Raw>(`${base}/import`, { method: "POST", body: JSON.stringify(body) }, userEmail, scopes);
    return r.id;
  }

  async deleteEvent(userEmail: string, calendarId: string, eventId: string): Promise<void> {
    try {
      await this.req(
        `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`,
        { method: "DELETE" },
        userEmail,
        [GOOGLE_CALENDAR_SCOPE],
      );
    } catch (err) {
      if (!(err instanceof IntegrationError && (err.status === 404 || err.status === 410))) throw err;
    }
  }
}

function mapUser(u: Raw): CloudUser {
  const ext = Array.isArray(u.externalIds) ? u.externalIds.find((e: Raw) => e.type === "organization") : null;
  return {
    provider: "google",
    externalId: u.id,
    username: u.primaryEmail,
    primaryEmail: u.primaryEmail,
    aliases: [...(u.aliases ?? []), ...(u.nonEditableAliases ?? [])],
    givenName: u.name?.givenName ?? null,
    surname: u.name?.familyName ?? null,
    displayName: u.name?.fullName ?? null,
    accountEnabled: u.suspended !== true && u.archived !== true,
    licences: [],
    orgUnitPath: u.orgUnitPath ?? null,
    employeeId: ext?.value ?? null,
  };
}
