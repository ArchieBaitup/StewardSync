import { Inject, Injectable, OnModuleDestroy } from "@nestjs/common";
import { createPrismaClient, PrismaClient, withTenant, type TenantTx } from "@stewardsync/db";
import { APP_CONFIG, type AppConfig } from "../config";

@Injectable()
export class PrismaService implements OnModuleDestroy {
  readonly client: PrismaClient;

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    this.client = createPrismaClient(config.DATABASE_URL);
  }

  /** Run work scoped to one organisation (RLS enforced in Postgres). */
  tenant<T>(organisationId: string, fn: (tx: TenantTx) => Promise<T>): Promise<T> {
    return withTenant(this.client, organisationId, fn);
  }

  async onModuleDestroy(): Promise<void> {
    await this.client.$disconnect();
  }
}
