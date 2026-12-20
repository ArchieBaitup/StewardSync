import type { INestApplication } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import cookieParser from "cookie-parser";
import helmet from "helmet";
import { AppModule } from "./app.module";
import { originCheck } from "./auth/origin-check.middleware";
import type { AppConfig } from "./config";
import { IntegrationErrorFilter } from "./common/errors";

export async function createApp(config: AppConfig): Promise<INestApplication> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule.forRoot(config), {
    logger: config.NODE_ENV === "test" && !process.env.TEST_LOGS ? false : ["log", "warn", "error"],
  });
  app.set("trust proxy", 1);
  app.use(helmet());
  app.use(cookieParser());
  app.use(originCheck(config.WEB_ORIGIN.split(",")));
  app.enableCors({ origin: config.WEB_ORIGIN.split(","), credentials: true });
  app.setGlobalPrefix("api");
  app.useGlobalFilters(new IntegrationErrorFilter());
  app.enableShutdownHooks();
  return app;
}
