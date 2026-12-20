import { DynamicModule, Module } from "@nestjs/common";
import { AuditService } from "./audit/audit.service";
import { OrgAccessGuard } from "./auth/org-access.guard";
import { SessionGuard } from "./auth/session.guard";
import { APP_CONFIG, type AppConfig } from "./config";
import { HealthController } from "./health/health.controller";
import { MeController } from "./me/me.controller";
import { OrganisationsController } from "./organisations/organisations.controller";
import { PrismaService } from "./prisma/prisma.service";

@Module({})
export class AppModule {
  static forRoot(config: AppConfig): DynamicModule {
    return {
      module: AppModule,
      controllers: [HealthController, MeController, OrganisationsController],
      providers: [{ provide: APP_CONFIG, useValue: config }, PrismaService, AuditService, SessionGuard, OrgAccessGuard],
    };
  }
}
