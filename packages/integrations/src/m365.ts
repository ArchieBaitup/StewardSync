import { HttpClient, TokenCache, type FetchLike } from "./http";
import { IntegrationError, type CloudGroupData, type CloudSnapshot, type CloudUser, type LicenceSku, type NewCloudUser } from "./types";

/**
 * Microsoft 365 via Microsoft Graph, app-only, using StewardSync's
 * multi-tenant app registration consented to by each customer tenant.
 * Exchange aliases and distribution lists are NOT done here: Graph can't,
 * so those go to the PowerShell worker (see pwsh-jobs.ts).
 */
export interface M365AppCredentials {
  clientId: string;
  clientSecret: string;
}

const GRAPH = "https://graph.microsoft.com/v1.0";

/** Permissions listed in the onboarding wizard (ARCHITECTURE.md section 6). */
export const M365_PERMISSIONS = {
  core: ["User.ReadWrite.All", "Group.ReadWrite.All", "GroupMember.ReadWrite.All", "Organization.Read.All", "LicenseAssignment.ReadWrite.All"],
  photos: ["ProfilePhoto.ReadWrite.All"],
  mfa: ["UserAuthenticationMethod.ReadWrite.All"],
  calendar: ["Calendars.ReadWrite"],
  exchange: ["Exchange.ManageAsApp (plus the Exchange Recipient Administrator role)"],
  onedrive: ["Sites.FullControl.All (SharePoint, only if OneDrive pre-provisioning is on)"],
};

/**
 * Admin consent request (learn.microsoft.com/entra/identity-platform/v2-admin-consent).
 * Microsoft says never to trust the `tenant` in the response, so callers must
 * pass the tenant id from a verified ID token and compare on return.
 */
export function m365AdminConsentUrl(app: M365AppCredentials, redirectUri: string, state: string, tenant = "organizations", loginBase = "https://login.microsoftonline.com"): string {
  const u = new URL(`${loginBase.replace(/\/$/, "")}/${encodeURIComponent(tenant)}/v2.0/adminconsent`);
  u.searchParams.set("client_id", app.clientId);
  u.searchParams.set("redirect_uri", redirectUri);
  u.searchParams.set("state", state);
  u.searchParams.set("scope", "https://graph.microsoft.com/.default");
  return u.href;
}

type Raw = Record<string, any>;

const AUTH_METHOD_PATHS: Record<string, string> = {
  "#microsoft.graph.phoneAuthenticationMethod": "phoneMethods",
  "#microsoft.graph.microsoftAuthenticatorAuthenticationMethod": "microsoftAuthenticatorMethods",
  "#microsoft.graph.fido2AuthenticationMethod": "fido2Methods",
  "#microsoft.graph.emailAuthenticationMethod": "emailMethods",
  "#microsoft.graph.softwareOathAuthenticationMethod": "softwareOathMethods",
  "#microsoft.graph.temporaryAccessPassAuthenticationMethod": "temporaryAccessPassMethods",
  "#microsoft.graph.windowsHelloForBusinessAuthenticationMethod": "windowsHelloForBusinessMethods",
};

export interface AuthMethodSummary {
  id: string;
  type: string;
  label: string;
  removable: boolean;
}

export class M365Client {
  private readonly http: HttpClient;
  private readonly tokens: TokenCache;
  readonly label = "Microsoft 365";

  constructor(
    private readonly app: M365AppCredentials,
    readonly tenantId: string,
    opts: { fetch?: FetchLike; sleep?: (ms: number) => Promise<void> } = {},
  ) {
    if (!/^[0-9a-f-]{36}$/i.test(tenantId)) throw new IntegrationError("Microsoft tenant id is not valid.", "bad_tenant");
    this.http = new HttpClient({ label: this.label, ...opts });
    this.tokens = new TokenCache(() =>
      this.http.json(`https://login.microsoftonline.com/${tenantId}/oauth2/v2.0/token`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_id: app.clientId,
          client_secret: app.clientSecret,
          grant_type: "client_credentials",
          scope: "https://graph.microsoft.com/.default",
        }).toString(),
      }),
    );
  }

  private async req<T>(path: string, init: RequestInit = {}): Promise<T> {
    const headers = new Headers(init.headers);
    headers.set("authorization", `Bearer ${await this.tokens.get()}`);
    return this.http.json<T>(path.startsWith("https://") ? path : `${GRAPH}${path}`, { ...init, headers });
  }

  private async all<T>(path: string, extraHeaders: Record<string, string> = {}): Promise<T[]> {
    const out: T[] = [];
    let next: string | undefined = path;
    while (next) {
      const res: { value: T[]; "@odata.nextLink"?: string } = await this.req(next, { headers: extraHeaders });
      out.push(...res.value);
      next = res["@odata.nextLink"];
    }
    return out;
  }

  async testConnection(): Promise<{ organisationName: string | null; verifiedDomains: string[]; initialDomain: string | null }> {
    const org = await this.req<{ value: Raw[] }>("/organization?$select=displayName,verifiedDomains");
    const o = org.value[0] ?? {};
    await this.req("/users?$top=1&$select=id");
    const domains: Raw[] = o.verifiedDomains ?? [];
    return {
      organisationName: o.displayName ?? null,
      verifiedDomains: domains.map((d) => d.name),
      initialDomain: domains.find((d) => d.isInitial)?.name ?? null,
    };
  }

  async snapshot(): Promise<CloudSnapshot> {
    const users = await this.users();
    const groups = await this.groups();
    const skus = await this.skus();
    return { provider: "m365", users, groups, skus, fetchedAt: new Date(), complete: true };
  }

  async users(): Promise<CloudUser[]> {
    const rows = await this.all<Raw>(
      "/users?$top=999&$select=id,userPrincipalName,mail,proxyAddresses,givenName,surname,displayName,accountEnabled,assignedLicenses,employeeId,userType",
    );
    return rows.filter((u) => u.userType !== "Guest").map(mapUser);
  }

  async getUser(id: string): Promise<CloudUser> {
    return mapUser(
      await this.req<Raw>(
        `/users/${encodeURIComponent(id)}?$select=id,userPrincipalName,mail,proxyAddresses,givenName,surname,displayName,accountEnabled,assignedLicenses,employeeId`,
      ),
    );
  }

  async groups(): Promise<CloudGroupData[]> {
    const rows = await this.all<Raw>("/groups?$top=999&$select=id,displayName,mail,groupTypes,mailEnabled,securityEnabled,membershipRule");
    const out: CloudGroupData[] = [];
    for (const g of rows) {
      const members = await this.all<Raw>(`/groups/${g.id}/members/microsoft.graph.user?$select=id&$top=999`);
      out.push({
        provider: "m365",
        externalId: g.id,
        name: g.displayName,
        email: g.mail ?? null,
        groupType: groupType(g),
        isDynamic: (g.groupTypes ?? []).includes("DynamicMembership"),
        memberIds: members.map((m) => m.id),
      });
    }
    return out;
  }

  async skus(): Promise<LicenceSku[]> {
    const rows = await this.all<Raw>("/subscribedSkus");
    return rows.map((s) => ({
      skuId: s.skuId,
      name: s.skuPartNumber,
      total: s.prepaidUnits?.enabled ?? null,
      consumed: s.consumedUnits ?? null,
    }));
  }

  async createUser(u: NewCloudUser): Promise<CloudUser> {
    const created = await this.req<Raw>("/users", {
      method: "POST",
      body: JSON.stringify({
        accountEnabled: true,
        displayName: u.displayName,
        givenName: u.givenName,
        surname: u.surname,
        mailNickname: u.username.split("@")[0]!.replace(/[^A-Za-z0-9._-]/g, ""),
        userPrincipalName: u.username,
        usageLocation: u.usageLocation ?? "GB",
        passwordProfile: { forceChangePasswordNextSignIn: true, password: u.initialPassword },
      }),
    });
    return mapUser(created);
  }

  /** Only attributes StewardSync owns are ever sent (attribute authority). */
  async updateUser(id: string, patch: Partial<{ givenName: string; surname: string; displayName: string; employeeId: string }>): Promise<void> {
    if (Object.keys(patch).length === 0) return;
    await this.req(`/users/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(patch) });
  }

  async setEnabled(id: string, enabled: boolean): Promise<void> {
    await this.req(`/users/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify({ accountEnabled: enabled }) });
  }

  async assignLicence(id: string, skuId: string): Promise<void> {
    await this.req(`/users/${encodeURIComponent(id)}/assignLicense`, {
      method: "POST",
      body: JSON.stringify({ addLicenses: [{ skuId, disabledPlans: [] }], removeLicenses: [] }),
    });
  }

  async removeLicence(id: string, skuId: string): Promise<void> {
    await this.req(`/users/${encodeURIComponent(id)}/assignLicense`, {
      method: "POST",
      body: JSON.stringify({ addLicenses: [], removeLicenses: [skuId] }),
    });
  }

  async addGroupMember(groupId: string, userId: string): Promise<void> {
    try {
      await this.req(`/groups/${encodeURIComponent(groupId)}/members/$ref`, {
        method: "POST",
        body: JSON.stringify({ "@odata.id": `${GRAPH}/directoryObjects/${userId}` }),
      });
    } catch (err) {
      // Already a member: Graph answers 400 "added object references already exist".
      if (err instanceof IntegrationError && err.status === 400 && /already exist/i.test(JSON.stringify(err.detail))) return;
      throw err;
    }
  }

  async removeGroupMember(groupId: string, userId: string): Promise<void> {
    try {
      await this.req(`/groups/${encodeURIComponent(groupId)}/members/${encodeURIComponent(userId)}/$ref`, { method: "DELETE" });
    } catch (err) {
      if (err instanceof IntegrationError && err.status === 404) return;
      throw err;
    }
  }

  async createGroup(name: string, kind: "security" | "m365"): Promise<CloudGroupData> {
    const nick = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "group";
    const body =
      kind === "m365"
        ? { displayName: name, mailNickname: nick, mailEnabled: true, securityEnabled: false, groupTypes: ["Unified"] }
        : { displayName: name, mailNickname: nick, mailEnabled: false, securityEnabled: true, groupTypes: [] };
    const g = await this.req<Raw>("/groups", { method: "POST", body: JSON.stringify(body) });
    return { provider: "m365", externalId: g.id, name: g.displayName, email: g.mail ?? null, groupType: groupType(g), isDynamic: false, memberIds: [] };
  }

  async setPhoto(id: string, bytes: Uint8Array, contentType: string): Promise<void> {
    await this.req(`/users/${encodeURIComponent(id)}/photo/$value`, {
      method: "PUT",
      headers: { "content-type": contentType },
      body: bytes as unknown as BodyInit,
    });
  }

  async revokeSessions(id: string): Promise<void> {
    await this.req(`/users/${encodeURIComponent(id)}/revokeSignInSessions`, { method: "POST" });
  }

  /**
   * Set a temporary password the user must change at next sign-in. App-only
   * password resets need the app's service principal to hold a suitable
   * directory role (User Administrator); without it Graph answers 403.
   */
  async resetPassword(id: string, temporaryPassword: string): Promise<void> {
    await this.req(`/users/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify({ passwordProfile: { forceChangePasswordNextSignIn: true, password: temporaryPassword } }),
    });
  }

  async listAuthMethods(id: string): Promise<AuthMethodSummary[]> {
    const rows = await this.all<Raw>(`/users/${encodeURIComponent(id)}/authentication/methods`);
    return rows.map((m) => {
      const type = m["@odata.type"] as string;
      return {
        id: m.id,
        type: AUTH_METHOD_PATHS[type] ?? type,
        label: m.displayName ?? m.phoneNumber ?? m.emailAddress ?? type.replace("#microsoft.graph.", ""),
        removable: Boolean(AUTH_METHOD_PATHS[type]),
      };
    });
  }

  /** Remove one method; the user re-registers it at next sign-in. */
  async removeAuthMethod(id: string, methodPath: string, methodId: string): Promise<void> {
    if (!Object.values(AUTH_METHOD_PATHS).includes(methodPath)) throw new IntegrationError("That kind of sign-in method can't be removed here.", "bad_method");
    await this.req(`/users/${encodeURIComponent(id)}/authentication/${methodPath}/${encodeURIComponent(methodId)}`, { method: "DELETE" });
  }

  async createTemporaryAccessPass(id: string, lifetimeMinutes = 60, usableOnce = true): Promise<{ pass: string; expiresAt: string }> {
    const r = await this.req<Raw>(`/users/${encodeURIComponent(id)}/authentication/temporaryAccessPassMethods`, {
      method: "POST",
      body: JSON.stringify({ lifetimeInMinutes: lifetimeMinutes, isUsableOnce: usableOnce }),
    });
    const start = new Date(r.startDateTime ?? Date.now());
    return { pass: r.temporaryAccessPass, expiresAt: new Date(start.getTime() + lifetimeMinutes * 60_000).toISOString() };
  }

  // Calendar import (no ICS subscription API exists; see FEASIBILITY.md).
  async ensureCalendar(userId: string, name: string, existingId?: string | null): Promise<string> {
    if (existingId) {
      try {
        await this.req(`/users/${encodeURIComponent(userId)}/calendars/${encodeURIComponent(existingId)}?$select=id`);
        return existingId;
      } catch (err) {
        if (!(err instanceof IntegrationError && err.status === 404)) throw err;
      }
    }
    const c = await this.req<Raw>(`/users/${encodeURIComponent(userId)}/calendars`, { method: "POST", body: JSON.stringify({ name }) });
    return c.id;
  }

  async upsertEvent(userId: string, calendarId: string, eventId: string | null, ev: CalendarEventInput): Promise<string> {
    const body = JSON.stringify({
      subject: ev.summary,
      body: { contentType: "text", content: ev.description ?? "" },
      location: { displayName: ev.location ?? "" },
      start: ev.allDay ? { dateTime: ev.start.slice(0, 10) + "T00:00:00", timeZone: "UTC" } : { dateTime: ev.start, timeZone: "UTC" },
      end: ev.allDay ? { dateTime: ev.end.slice(0, 10) + "T00:00:00", timeZone: "UTC" } : { dateTime: ev.end, timeZone: "UTC" },
      isAllDay: ev.allDay,
      transactionId: ev.uid.slice(0, 200),
    });
    const base = `/users/${encodeURIComponent(userId)}/calendars/${encodeURIComponent(calendarId)}/events`;
    if (eventId) {
      try {
        await this.req(`${base}/${encodeURIComponent(eventId)}`, { method: "PATCH", body });
        return eventId;
      } catch (err) {
        if (!(err instanceof IntegrationError && err.status === 404)) throw err;
      }
    }
    const created = await this.req<Raw>(base, { method: "POST", body });
    return created.id;
  }

  async deleteEvent(userId: string, calendarId: string, eventId: string): Promise<void> {
    try {
      await this.req(`/users/${encodeURIComponent(userId)}/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`, { method: "DELETE" });
    } catch (err) {
      if (!(err instanceof IntegrationError && err.status === 404)) throw err;
    }
  }
}

export interface CalendarEventInput {
  uid: string;
  summary: string;
  description?: string;
  location?: string;
  /** ISO 8601 in UTC */
  start: string;
  end: string;
  allDay: boolean;
}

function groupType(g: Raw): string {
  const types: string[] = g.groupTypes ?? [];
  if (types.includes("Unified")) return "m365";
  if (g.mailEnabled && g.securityEnabled) return "mail_security";
  if (g.mailEnabled) return "distribution";
  return "security";
}

function mapUser(u: Raw): CloudUser {
  const proxies: string[] = u.proxyAddresses ?? [];
  const primary = proxies.find((p) => p.startsWith("SMTP:"))?.slice(5) ?? u.mail ?? null;
  const aliases = proxies.filter((p) => p.startsWith("smtp:")).map((p) => p.slice(5));
  return {
    provider: "m365",
    externalId: u.id,
    username: u.userPrincipalName,
    primaryEmail: primary,
    aliases,
    givenName: u.givenName ?? null,
    surname: u.surname ?? null,
    displayName: u.displayName ?? null,
    accountEnabled: u.accountEnabled !== false,
    licences: (u.assignedLicenses ?? []).map((l: Raw) => l.skuId),
    orgUnitPath: null,
    employeeId: u.employeeId ?? null,
  };
}
