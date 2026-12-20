import type { AppConfig } from "../../config";

export type ProviderId = "entra" | "google" | "dev";

export interface ProviderDefinition {
  id: ProviderId;
  label: string;
  issuer: string;
  clientId: string;
  clientSecret: string;
  scope: string;
  /** Only the dev provider may use plain http (local mock issuers). */
  allowInsecure: boolean;
}

/** Stable identity extracted from verified ID token claims. */
export interface VerifiedIdentity {
  subject: string;
  /** Lower-cased address used to match invites; only a verified one. */
  email: string | null;
  displayName: string;
  authTime: Date;
}

export function configuredProviders(config: AppConfig): Map<ProviderId, ProviderDefinition> {
  const out = new Map<ProviderId, ProviderDefinition>();
  if (config.OIDC_ENTRA_CLIENT_ID && config.OIDC_ENTRA_CLIENT_SECRET) {
    out.set("entra", {
      id: "entra",
      label: "Microsoft",
      // Work and school accounts from any tenant; openid-client validates the
      // per-tenant issuer via the {tenantid} template in discovery metadata.
      issuer: "https://login.microsoftonline.com/organizations/v2.0",
      clientId: config.OIDC_ENTRA_CLIENT_ID,
      clientSecret: config.OIDC_ENTRA_CLIENT_SECRET,
      scope: "openid profile email",
      allowInsecure: false,
    });
  }
  if (config.OIDC_GOOGLE_CLIENT_ID && config.OIDC_GOOGLE_CLIENT_SECRET) {
    out.set("google", {
      id: "google",
      label: "Google",
      issuer: "https://accounts.google.com",
      clientId: config.OIDC_GOOGLE_CLIENT_ID,
      clientSecret: config.OIDC_GOOGLE_CLIENT_SECRET,
      scope: "openid profile email",
      allowInsecure: false,
    });
  }
  if (config.OIDC_DEV_ISSUER && config.OIDC_DEV_CLIENT_ID && config.OIDC_DEV_CLIENT_SECRET) {
    out.set("dev", {
      id: "dev",
      label: "Development sign-in",
      issuer: config.OIDC_DEV_ISSUER,
      clientId: config.OIDC_DEV_CLIENT_ID,
      clientSecret: config.OIDC_DEV_CLIENT_SECRET,
      scope: "openid profile email",
      allowInsecure: config.NODE_ENV !== "production",
    });
  }
  return out;
}

type Claims = Record<string, unknown>;
const str = (v: unknown): string | null => (typeof v === "string" && v.length > 0 ? v : null);

function authTimeOf(claims: Claims): Date {
  return typeof claims.auth_time === "number" ? new Date(claims.auth_time * 1000) : new Date();
}

/**
 * Turn verified ID token claims into the identity we store.
 *
 * - Entra: subject is tenant id + object id (immutable). We match invites on
 *   `preferred_username` (the UPN, whose domain the tenant has verified), not
 *   the `email` claim, which Entra does not guarantee is verified.
 * - Google and dev: subject is `sub`; email only if `email_verified` is true.
 */
export function identityFromClaims(provider: ProviderId, claims: Claims): VerifiedIdentity {
  const name = str(claims.name) ?? str(claims.preferred_username) ?? str(claims.email) ?? "Unknown";
  if (provider === "entra") {
    const tid = str(claims.tid);
    const oid = str(claims.oid);
    if (!tid || !oid) throw new Error("Entra ID token is missing tid or oid");
    const upn = str(claims.preferred_username);
    return { subject: `${tid}:${oid}`, email: upn ? upn.toLowerCase() : null, displayName: name, authTime: authTimeOf(claims) };
  }
  const sub = str(claims.sub);
  if (!sub) throw new Error("ID token is missing sub");
  const email = claims.email_verified === true ? str(claims.email) : null;
  return { subject: sub, email: email ? email.toLowerCase() : null, displayName: name, authTime: authTimeOf(claims) };
}
