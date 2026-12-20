import type { TenantTx } from "@stewardsync/db";
import { ChurchSuiteClient, GoogleClient, IntegrationError, M365Client, type FetchLike } from "@stewardsync/integrations";
import type { PlatformConfig } from "./env";

export interface OrgClients {
  source: ChurchSuiteClient | null;
  m365: M365Client | null;
  google: GoogleClient | null;
  m365Config: { tenantId: string; defaultUsageLocation: string; sharepointAdminUrl: string | null; exchangeEnabled: boolean; initialDomain: string | null } | null;
  googleConfig: { adminEmail: string; domain: string } | null;
}

/** Build API clients for one organisation from its stored connections. */
export async function buildClients(
  tx: TenantTx,
  organisationId: string,
  platform: PlatformConfig,
  fetchImpl?: FetchLike,
  sleep?: (ms: number) => Promise<void>,
): Promise<OrgClients> {
  const org = await tx.organisation.findUniqueOrThrow({ where: { id: organisationId }, select: { dataKeyEnc: true } });
  const src = await tx.sourceConnection.findFirst();
  const clouds = await tx.cloudConnection.findMany();
  const opts = { ...(fetchImpl ? { fetch: fetchImpl } : {}), ...(sleep ? { sleep } : {}) };
  let source: ChurchSuiteClient | null = null;
  if (src && org.dataKeyEnc) {
    source = new ChurchSuiteClient(
      { kind: src.kind, clientId: src.clientId, clientSecret: platform.keyRing.decrypt(organisationId, org.dataKeyEnc, src.secretEnc), writeEnabled: src.writeEnabled },
      opts,
    );
  }
  let m365: M365Client | null = null;
  let m365Config: OrgClients["m365Config"] = null;
  let google: GoogleClient | null = null;
  let googleConfig: OrgClients["googleConfig"] = null;
  for (const c of clouds) {
    const cfg = (c.config ?? {}) as Record<string, string>;
    if (c.kind === "m365" && platform.m365App) {
      m365 = new M365Client(platform.m365App, c.tenantRef, opts);
      m365Config = { tenantId: c.tenantRef, defaultUsageLocation: cfg.defaultUsageLocation ?? "GB", sharepointAdminUrl: cfg.sharepointAdminUrl ?? null, exchangeEnabled: c.features.includes("exchange"), initialDomain: cfg.initialDomain ?? null };
    }
    if (c.kind === "google" && platform.googleServiceAccount && cfg.adminEmail) {
      google = new GoogleClient(platform.googleServiceAccount, cfg.adminEmail, c.tenantRef || "my_customer", opts);
      googleConfig = { adminEmail: cfg.adminEmail, domain: cfg.domain ?? cfg.adminEmail.split("@")[1]! };
    }
  }
  return { source, m365, google, m365Config, googleConfig };
}

export function requireClient<T>(client: T | null, what: string): T {
  if (!client) throw new IntegrationError(`${what} is not connected for this organisation.`, "not_connected");
  return client;
}
