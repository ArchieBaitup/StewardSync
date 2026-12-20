import { Controller, Get, HttpCode, Inject, OnModuleDestroy, ServiceUnavailableException } from "@nestjs/common";
import { Redis } from "ioredis";
import { APP_CONFIG, type AppConfig } from "../config";
import { PrismaService } from "../prisma/prisma.service";

@Controller("health")
export class HealthController implements OnModuleDestroy {
  private readonly redis: Redis;

  constructor(
    private readonly prisma: PrismaService,
    @Inject(APP_CONFIG) config: AppConfig,
  ) {
    this.redis = new Redis(config.REDIS_URL, { lazyConnect: true, maxRetriesPerRequest: 1, enableOfflineQueue: false });
  }

  /** Liveness: the process is up. */
  @Get("live")
  @HttpCode(200)
  live() {
    return { status: "ok" };
  }

  /** Readiness: dependencies are reachable. */
  @Get("ready")
  async ready() {
    const checks: Record<string, "ok" | "error"> = { database: "error", redis: "error" };
    try {
      await this.prisma.client.$queryRaw`SELECT 1`;
      checks.database = "ok";
    } catch {
      /* reported below */
    }
    try {
      if (this.redis.status === "wait") await this.redis.connect();
      await this.redis.ping();
      checks.redis = "ok";
    } catch {
      /* reported below */
    }
    if (Object.values(checks).some((v) => v !== "ok")) throw new ServiceUnavailableException({ status: "error", checks });
    return { status: "ok", checks };
  }

  async onModuleDestroy(): Promise<void> {
    this.redis.disconnect();
  }
}
