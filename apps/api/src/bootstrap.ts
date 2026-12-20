import type { INestApplication } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import cookieParser from "cookie-parser";
import { raw } from "express";
import helmet from "helmet";
import { AppModule } from "./app.module";
import { originCheck } from "./auth/origin-check.middleware";
import type { AppConfig } from "./config";
import { IntegrationErrorFilter } from "./common/errors";
import { rateLimit } from "./common/rate-limit.middleware";

export async function createApp(config: AppConfig): Promise<INestApplication> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule.forRoot(config), {
    logger: config.NODE_ENV === "test" && !process.env.TEST_LOGS ? false : ["log", "warn", "error"],
  });
  app.set("trust proxy", 1);
  app.use(helmet());
  // Off by default in tests; 600/min per IP otherwise.
  const perMinute = config.RATE_LIMIT_PER_MINUTE ?? (config.NODE_ENV === "test" ? 0 : 600);
  if (perMinute > 0) app.use(rateLimit({ redisUrl: config.REDIS_URL, perMinute, authPerMinute: config.RATE_LIMIT_AUTH_PER_MINUTE }));
  app.use(cookieParser());
  // Logo uploads arrive as the raw image; everything else is JSON.
  app.use("/api/orgs/:orgId/branding/logo", raw({ type: () => true, limit: "300kb" }));
  app.use(originCheck(config.WEB_ORIGIN.split(",")));
  app.enableCors({ origin: config.WEB_ORIGIN.split(","), credentials: true });
  app.setGlobalPrefix("api");
  app.useGlobalFilters(new IntegrationErrorFilter());
  app.enableShutdownHooks();
  return app;
}
