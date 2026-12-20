import { z } from "zod";

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(3001),
  /** Connection as the non-owner application role (RLS applies). */
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().min(1).default("redis://localhost:6379"),
  /** Comma-separated origins allowed to call the API with credentials. */
  WEB_ORIGIN: z.string().default("http://localhost:3000"),
  SESSION_COOKIE_NAME: z.string().default("ss_session"),
  /** Public base URL of the API, used to build OIDC redirect URIs. */
  PUBLIC_API_URL: z.string().url().default("http://localhost:3001"),
  /** At least 32 characters. Encrypts the short-lived OIDC login cookie. */
  SESSION_SECRET: z.string().min(32),
  /** Requests per minute per IP (0 turns the limit off). */
  RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(0).optional(),
  RATE_LIMIT_AUTH_PER_MINUTE: z.coerce.number().int().min(0).default(30),
  SESSION_TTL_HOURS: z.coerce.number().positive().default(12),

  // Platform-wide identity providers for portal sign-in. Each is enabled
  // when its client id and secret are set.
  OIDC_ENTRA_CLIENT_ID: z.string().optional(),
  OIDC_ENTRA_CLIENT_SECRET: z.string().optional(),
  OIDC_GOOGLE_CLIENT_ID: z.string().optional(),
  OIDC_GOOGLE_CLIENT_SECRET: z.string().optional(),
  // Development/test provider (any standards-compliant OIDC issuer).
  // Refused when NODE_ENV=production.
  OIDC_DEV_ISSUER: z.string().url().optional(),
  OIDC_DEV_CLIENT_ID: z.string().optional(),
  OIDC_DEV_CLIENT_SECRET: z.string().optional(),

  // Platform secrets shared with the worker (see docs/deployment.md).
  /** 32 random bytes, base64. Encrypts each organisation's data key. */
  MASTER_KEY: z.string().optional(),
  MASTER_KEY_FILE: z.string().optional(),
  /** The platform's multi-tenant Entra app (customers grant admin consent). */
  M365_APP_CLIENT_ID: z.string().optional(),
  M365_APP_CLIENT_SECRET: z.string().optional(),
  /** Microsoft sign-in host. Only tests point this elsewhere. */
  M365_LOGIN_BASE: z.string().url().default("https://login.microsoftonline.com"),
  /** OIDC issuer used to confirm which tenant the consenting admin belongs to. */
  M365_CONSENT_ISSUER: z.string().url().optional(),
  /** Google service account used with domain-wide delegation. */
  GOOGLE_SERVICE_ACCOUNT_JSON: z.string().optional(),
  GOOGLE_SERVICE_ACCOUNT_FILE: z.string().optional(),
});

export type AppConfig = z.infer<typeof schema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const fields = parsed.error.issues.map((i) => i.path.join(".")).join(", ");
    throw new Error(`Invalid configuration: ${fields}`);
  }
  if (parsed.data.NODE_ENV === "production" && parsed.data.OIDC_DEV_ISSUER) {
    throw new Error("Invalid configuration: OIDC_DEV_ISSUER is not allowed in production");
  }
  if (!parsed.data.MASTER_KEY && !parsed.data.MASTER_KEY_FILE) throw new Error("Invalid configuration: MASTER_KEY or MASTER_KEY_FILE is required");
  return parsed.data;
}

export const APP_CONFIG = Symbol("APP_CONFIG");
