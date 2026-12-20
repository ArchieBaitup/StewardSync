import { IntegrationError } from "./types";

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface HttpOptions {
  fetch?: FetchLike;
  maxRetries?: number;
  /** Minimum ms between requests for this client (simple rate limit). */
  minIntervalMs?: number;
  sleep?: (ms: number) => Promise<void>;
  label: string;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Small HTTP helper: JSON, retries with exponential backoff on 429/5xx and
 * network errors, honours Retry-After, and spaces requests out.
 */
export class HttpClient {
  private readonly f: FetchLike;
  private readonly maxRetries: number;
  private readonly minInterval: number;
  private readonly sleep: (ms: number) => Promise<void>;
  private last = 0;

  constructor(private readonly opts: HttpOptions) {
    this.f = opts.fetch ?? ((i, init) => fetch(i, init));
    this.maxRetries = opts.maxRetries ?? 4;
    this.minInterval = opts.minIntervalMs ?? 0;
    this.sleep = opts.sleep ?? defaultSleep;
  }

  async raw(url: string, init: RequestInit = {}): Promise<Response> {
    for (let attempt = 0; ; attempt++) {
      const wait = this.last + this.minInterval - Date.now();
      if (wait > 0) await this.sleep(wait);
      this.last = Date.now();
      let res: Response;
      try {
        res = await this.f(url, init);
      } catch (err) {
        if (attempt >= this.maxRetries) {
          throw new IntegrationError(`${this.opts.label} could not be reached.`, "network", undefined, true, String(err));
        }
        await this.sleep(backoff(attempt));
        continue;
      }
      if ((res.status === 429 || res.status >= 500) && attempt < this.maxRetries) {
        const ra = Number(res.headers.get("retry-after"));
        await this.sleep(Number.isFinite(ra) && ra > 0 ? Math.min(ra, 120) * 1000 : backoff(attempt));
        continue;
      }
      return res;
    }
  }

  async json<T>(url: string, init: RequestInit = {}): Promise<T> {
    const headers = new Headers(init.headers);
    if (!headers.has("accept")) headers.set("accept", "application/json");
    if (init.body && typeof init.body === "string" && !headers.has("content-type")) headers.set("content-type", "application/json");
    const res = await this.raw(url, { ...init, headers });
    const text = await res.text();
    if (!res.ok) throw toError(this.opts.label, res.status, text);
    return (text ? JSON.parse(text) : {}) as T;
  }
}

function backoff(attempt: number): number {
  return Math.min(30_000, 500 * 2 ** attempt) + Math.floor(Math.random() * 250);
}

function toError(label: string, status: number, body: string): IntegrationError {
  let detail: unknown = body;
  try {
    detail = JSON.parse(body);
  } catch {
    /* keep text */
  }
  const providerMsg = extractMessage(detail);
  if (status === 401) return new IntegrationError(`${label} rejected our credentials. Reconnect the integration.`, "unauthorised", status, false, detail);
  if (status === 403) return new IntegrationError(`${label} refused this action: the connection is missing a permission${providerMsg ? ` (${providerMsg})` : ""}.`, "forbidden", status, false, detail);
  if (status === 404) return new IntegrationError(`${label} could not find the record.`, "not_found", status, false, detail);
  if (status === 409) return new IntegrationError(`${label} reported a conflict${providerMsg ? `: ${providerMsg}` : ""}.`, "conflict", status, false, detail);
  if (status === 429) return new IntegrationError(`${label} is rate limiting us. The change will be retried.`, "rate_limited", status, true, detail);
  if (status >= 500) return new IntegrationError(`${label} had a temporary error. The change will be retried.`, "server_error", status, true, detail);
  return new IntegrationError(`${label} rejected the request${providerMsg ? `: ${providerMsg}` : ""}.`, "bad_request", status, false, detail);
}

function extractMessage(detail: unknown): string | null {
  if (!detail || typeof detail !== "object") return null;
  const d = detail as Record<string, any>;
  return d.error?.message ?? d.error_description ?? d.message ?? (typeof d.error === "string" ? d.error : null) ?? null;
}

/** Cache for client-credentials tokens. */
export class TokenCache {
  private token: { value: string; exp: number } | null = null;
  private inflight: Promise<string> | null = null;
  constructor(private readonly fetchToken: () => Promise<{ access_token: string; expires_in?: number }>) {}
  async get(): Promise<string> {
    if (this.token && this.token.exp > Date.now() + 60_000) return this.token.value;
    // Concurrent callers share one token request.
    this.inflight ??= this.fetchToken()
      .then((t) => {
        this.token = { value: t.access_token, exp: Date.now() + (t.expires_in ?? 3600) * 1000 };
        return t.access_token;
      })
      .finally(() => {
        this.inflight = null;
      });
    return this.inflight;
  }
}
