import { DynamicModule, Module } from "@nestjs/common";
import { ActionsController } from "./actions/actions.controller";
import { BrandingController } from "./branding/branding.controller";
import { AuditService } from "./audit/audit.service";
import { AuthController } from "./auth/auth.controller";
import { LoginService } from "./auth/login.service";
import { OidcService } from "./auth/oidc/oidc.service";
import { OrgAccessGuard } from "./auth/org-access.guard";
import { SessionGuard } from "./auth/session.guard";
import { APP_CONFIG, type AppConfig } from "./config";
import { DashboardController } from "./dashboard/dashboard.controller";
import { DirectoryController } from "./directory/directory.controller";
import { HealthController } from "./health/health.controller";
import { IntegrationsController } from "./integrations/integrations.controller";
import { MatchingController } from "./matching/matching.controller";
import { MeController } from "./me/me.controller";
import { MembersController } from "./members/members.controller";
import { OrganisationsController } from "./organisations/organisations.controller";
import { PeopleController } from "./people/people.controller";
import { PlatformController, PlatformOwnerGuard } from "./platform/platform.controller";
import { PrismaService } from "./prisma/prisma.service";
import { RulesController } from "./rules/rules.controller";
import { RuntimeService } from "./runtime/runtime.service";
import { SettingsController } from "./settings/settings.controller";
import { SyncController } from "./sync/sync.controller";

@Module({})
export class AppModule {
  static forRoot(config: AppConfig): DynamicModule {
    return {
      module: AppModule,
      controllers: [BrandingController, 
        AuthController,
        HealthController,
        MeController,
        OrganisationsController,
        DashboardController,
        IntegrationsController,
        PeopleController,
        MatchingController,
        DirectoryController,
        RulesController,
        SyncController,
        ActionsController,
        SettingsController,
        MembersController,
        PlatformController,
      ],
      providers: [{ provide: APP_CONFIG, useValue: config }, PrismaService, AuditService, RuntimeService, SessionGuard, OrgAccessGuard, PlatformOwnerGuard, OidcService, LoginService],
    };
  }
}
