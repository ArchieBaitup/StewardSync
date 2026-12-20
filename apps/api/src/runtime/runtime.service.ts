import { Inject, Injectable, OnModuleDestroy } from "@nestjs/common";
import type { TenantTx } from "@stewardsync/db";
import { buildClients, loadPlatformConfig, Queues, redisConnection, type OrgClients, type PlatformConfig, type RunJob } from "@stewardsync/runtime";
import { APP_CONFIG, type AppConfig } from "../config";

/** Platform secrets, background queues and per-organisation API clients. */
@Injectable()
export class RuntimeService implements OnModuleDestroy {
  readonly platform: PlatformConfig;
  private queuesInstance: Queues | null = null;

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {
    this.platform = loadPlatformConfig({ ...process.env, ...stringEnv(config) });
  }

  get queues(): Queues {
    this.queuesInstance ??= new Queues(redisConnection(this.config.REDIS_URL));
    return this.queuesInstance;
  }

  async enqueue(job: RunJob): Promise<void> {
    await this.queues.enqueueRun(job);
  }

  /** Make sure the organisation has a data key, creating one the first time. */
  async ensureDataKey(tx: TenantTx, organisationId: string): Promise<string> {
    const org = await tx.organisation.findUniqueOrThrow({ where: { id: organisationId }, select: { dataKeyEnc: true } });
    if (org.dataKeyEnc) return org.dataKeyEnc;
    const dataKeyEnc = this.platform.keyRing.newDataKey(organisationId);
    await tx.organisation.update({ where: { id: organisationId }, data: { dataKeyEnc } });
    return dataKeyEnc;
  }

  clients(tx: TenantTx, organisationId: string): Promise<OrgClients> {
    return buildClients(tx, organisationId, this.platform);
  }

  async onModuleDestroy() {
    await this.queuesInstance?.close();
  }
}

function stringEnv(c: AppConfig): Record<string, string> {
  const out: Record<string, string> = { REDIS_URL: c.REDIS_URL };
  for (const k of ["MASTER_KEY", "MASTER_KEY_FILE", "M365_APP_CLIENT_ID", "M365_APP_CLIENT_SECRET", "GOOGLE_SERVICE_ACCOUNT_JSON", "GOOGLE_SERVICE_ACCOUNT_FILE"] as const) {
    if (c[k]) out[k] = c[k]!;
  }
  return out;
}
