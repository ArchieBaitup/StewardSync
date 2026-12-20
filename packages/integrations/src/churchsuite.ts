import { HttpClient, TokenCache, type FetchLike } from "./http";
import { IntegrationError, type SourceContact, type SourceSnapshot, type SourceTagData, type SourceUser } from "./types";

/**
 * CharitySuite / ChurchSuite Core API v2 connector. Both products share the
 * API; only the domains differ (docs/research/FEASIBILITY.md section 1).
 */
export type SourceKind = "churchsuite" | "charitysuite";

export const SOURCE_SCOPES_READ = ["account", "addressbook.read", "users.read"];
export const SOURCE_SCOPES_WRITE = ["addressbook.write"];

export interface SourceCredentials {
  kind: SourceKind;
  clientId: string;
  clientSecret: string;
  writeEnabled: boolean;
}

interface Page<T> {
  data: T[];
  pagination?: { next_page: number | null; num_results?: number };
}

type Raw = Record<string, any>;

export class ChurchSuiteClient {
  private readonly http: HttpClient;
  private readonly tokens: TokenCache;
  readonly apiBase: string;
  readonly tokenUrl: string;
  readonly label: string;

  constructor(private readonly creds: SourceCredentials, opts: { fetch?: FetchLike; sleep?: (ms: number) => Promise<void> } = {}) {
    const domain = creds.kind === "charitysuite" ? "charitysuite.com" : "churchsuite.com";
    this.apiBase = `https://api.${domain}/v2`;
    this.tokenUrl = `https://login.${domain}/oauth2/token`;
    this.label = creds.kind === "charitysuite" ? "CharitySuite" : "ChurchSuite";
    // 120 requests per 60 s per account: stay under it with ~2/s.
    this.http = new HttpClient({ label: this.label, minIntervalMs: 550, ...opts });
    const scopes = [...SOURCE_SCOPES_READ, ...(creds.writeEnabled ? SOURCE_SCOPES_WRITE : [])].join(" ");
    this.tokens = new TokenCache(() =>
      this.http.json(this.tokenUrl, {
        method: "POST",
        headers: {
          authorization: `Basic ${Buffer.from(`${encodeURIComponent(creds.clientId)}:${encodeURIComponent(creds.clientSecret)}`).toString("base64")}`,
          "content-type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({ grant_type: "client_credentials", scope: scopes }).toString(),
      }),
    );
  }

  private async req<T>(path: string, init: RequestInit = {}): Promise<T> {
    const token = await this.tokens.get();
    const headers = new Headers(init.headers);
    headers.set("authorization", `Bearer ${token}`);
    return this.http.json<T>(`${this.apiBase}${path}`, { ...init, headers });
  }

  private async all<T>(path: string, params: Record<string, string> = {}): Promise<T[]> {
    const out: T[] = [];
    for (let page = 1; page < 10_000; ) {
      const qs = new URLSearchParams({ ...params, per_page: "250", page: String(page) });
      const res = await this.req<Page<T>>(`${path}?${qs}`);
      out.push(...(res.data ?? []));
      const next = res.pagination?.next_page;
      if (!next) return out;
      page = next;
    }
    throw new IntegrationError(`${this.label} returned too many pages.`, "pagination");
  }

  /** Connection test: token, account details, and a probe of each scope. */
  async testConnection(): Promise<{ accountName: string | null; accountType: string | null; scopes: string[] }> {
    const account = await this.req<{ data: Raw }>("/account/info").catch(() => this.req<{ data: Raw }>("/account"));
    const scopes: string[] = ["account"];
    await this.req(`/addressbook/contacts?per_page=1`);
    scopes.push("addressbook.read");
    await this.req(`/account/users?per_page=1`);
    scopes.push("users.read");
    if (this.creds.writeEnabled) scopes.push("addressbook.write");
    return { accountName: account.data?.name ?? null, accountType: account.data?.type ?? null, scopes };
  }

  async snapshot(): Promise<SourceSnapshot> {
    const [contacts, users, tags] = await Promise.all([this.contacts(), this.users(), this.tagsWithMembers()]);
    return { contacts, users, tags, fetchedAt: new Date(), complete: true };
  }

  async contacts(): Promise<SourceContact[]> {
    const rows = await this.all<Raw>("/addressbook/contacts", { status: "active" });
    return rows.map(mapContact);
  }

  async users(): Promise<SourceUser[]> {
    const rows = await this.all<Raw>("/account/users");
    return rows.map((u) => ({
      externalId: String(u.id),
      contactExternalId: u.contact_id != null ? String(u.contact_id) : null,
      name: u.name ?? "",
      email: u.email ?? null,
      userType: u.user_type ?? null,
      status: u.status ?? null,
      icalUrl: u.ical_url ?? null,
    }));
  }

  async tagsWithMembers(): Promise<SourceTagData[]> {
    const tags = await this.all<Raw>("/addressbook/tags");
    const out: SourceTagData[] = [];
    for (const t of tags) {
      const members = await this.all<Raw>("/addressbook/tag_resources", { "tag_ids[]": String(t.id) });
      out.push({
        externalId: String(t.id),
        name: t.name,
        isSmart: t.is_smart === true,
        memberContactIds: members
          .map((m) => (m.person?.type === "contact" ? m.person.id : m.contact_id))
          .filter((v) => v != null)
          .map(String),
      });
    }
    return out;
  }

  async createTag(name: string): Promise<string> {
    this.requireWrite();
    const res = await this.req<{ data: Raw }>("/addressbook/tags", { method: "POST", body: JSON.stringify({ name, is_smart: false }) });
    return String(res.data.id);
  }

  async addTagMember(tagId: string, contactId: string): Promise<void> {
    this.requireWrite();
    await this.req("/addressbook/tag_resources", {
      method: "POST",
      body: JSON.stringify({ tag_id: Number(tagId), person: { type: "contact", id: Number(contactId) } }),
    });
  }

  async removeTagMember(tagId: string, contactId: string): Promise<void> {
    this.requireWrite();
    const qs = new URLSearchParams({ tag_id: tagId, contact_id: contactId });
    await this.req(`/addressbook/tag_resources?${qs}`, { method: "DELETE" });
  }

  async getContact(id: string): Promise<SourceContact> {
    const res = await this.req<{ data: Raw }>(`/addressbook/contacts/${encodeURIComponent(id)}`);
    return mapContact(res.data);
  }

  /**
   * D5: set the contact's main email to the organisation address, keeping the
   * previous personal address in a contact note first. If the note can't be
   * written the email is left unchanged.
   */
  async setContactEmailPreservingPrevious(id: string, newEmail: string): Promise<{ previous: string | null; changed: boolean }> {
    this.requireWrite();
    const current = await this.getContact(id);
    if (current.email && current.email.toLowerCase() === newEmail.toLowerCase()) return { previous: current.email, changed: false };
    if (current.email) {
      await this.req(`/addressbook/contacts/${encodeURIComponent(id)}/notes`, {
        method: "POST",
        body: JSON.stringify({
          content: `Personal email address before StewardSync set the organisation address: ${current.email}`,
          pinned: false,
        }),
      });
    }
    await this.req(`/addressbook/contacts/${encodeURIComponent(id)}`, { method: "PUT", body: JSON.stringify({ email: newEmail }) });
    return { previous: current.email, changed: true };
  }

  /** Download a profile image (CDN URL from the contact record). */
  async downloadImage(url: string): Promise<{ bytes: Uint8Array; contentType: string }> {
    if (!/^https:\/\/[^/]*\.(churchsuite|charitysuite)\.com\//.test(url)) {
      throw new IntegrationError("Refusing to fetch an image from an unexpected host.", "bad_image_host");
    }
    const res = await this.http.raw(url);
    if (!res.ok) throw new IntegrationError(`${this.label} image could not be downloaded.`, "image", res.status);
    return { bytes: new Uint8Array(await res.arrayBuffer()), contentType: res.headers.get("content-type") ?? "image/jpeg" };
  }

  private requireWrite() {
    if (!this.creds.writeEnabled) throw new IntegrationError(`Write access to ${this.label} is turned off for this organisation.`, "write_disabled");
  }
}

function mapContact(c: Raw): SourceContact {
  const img = c.image && typeof c.image === "object" ? c.image : null;
  return {
    externalId: String(c.id),
    firstName: c.first_name ?? "",
    lastName: c.last_name ?? "",
    email: c.email || null,
    mobile: c.mobile || null,
    siteIds: Array.isArray(c.site_ids) ? c.site_ids.map(String) : [],
    status: c.status ?? null,
    imageUrl: img ? (img.lg ?? img.md ?? img.sm ?? null) : null,
    imageUploadedAt: img?.uploaded_at ? new Date(img.uploaded_at) : null,
    modifiedAt: c.modified_at ? new Date(c.modified_at) : null,
  };
}

/** Fetch a user's personal iCal feed (secret URL on the source domain). */
export async function fetchIcalFeed(url: string, f: FetchLike = (i, init) => fetch(i, init)): Promise<string> {
  if (!/^https:\/\/[a-z0-9-]+\.(churchsuite|charitysuite)\.com\/ical\//i.test(url)) {
    throw new IntegrationError("The calendar feed URL is not a CharitySuite or ChurchSuite feed.", "bad_feed_host");
  }
  const res = await f(url, { headers: { accept: "text/calendar" } });
  if (!res.ok) throw new IntegrationError("The personal calendar feed could not be downloaded.", "feed", res.status, res.status >= 500);
  return res.text();
}
