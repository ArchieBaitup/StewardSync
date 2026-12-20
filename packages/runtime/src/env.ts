import { readFileSync } from "node:fs";
import { KeyRing, parseMasterKey } from "@stewardsync/core";
import type { GoogleServiceAccount, M365AppCredentials } from "@stewardsync/integrations";

/** Platform-level credentials shared by every organisation. */
export interface PlatformConfig {
  keyRing: KeyRing;
  m365App: M365AppCredentials | null;
  googleServiceAccount: GoogleServiceAccount | null;
  redisUrl: string;
}

export function loadPlatformConfig(env: NodeJS.ProcessEnv = process.env): PlatformConfig {
  const keyRing = new KeyRing(parseMasterKey(env.MASTER_KEY ?? (env.MASTER_KEY_FILE ? readFileSync(env.MASTER_KEY_FILE, "utf8").trim() : undefined)));
  const m365App = env.M365_APP_CLIENT_ID && env.M365_APP_CLIENT_SECRET ? { clientId: env.M365_APP_CLIENT_ID, clientSecret: env.M365_APP_CLIENT_SECRET } : null;
  let googleServiceAccount: GoogleServiceAccount | null = null;
  const saJson = env.GOOGLE_SERVICE_ACCOUNT_JSON ?? (env.GOOGLE_SERVICE_ACCOUNT_FILE ? readFileSync(env.GOOGLE_SERVICE_ACCOUNT_FILE, "utf8").trim() : undefined);
  if (saJson) {
    const parsed = JSON.parse(saJson) as GoogleServiceAccount;
    if (!parsed.client_email || !parsed.private_key) throw new Error("Google service account JSON is missing client_email or private_key");
    googleServiceAccount = parsed;
  }
  return { keyRing, m365App, googleServiceAccount, redisUrl: env.REDIS_URL ?? "redis://localhost:6379" };
}
