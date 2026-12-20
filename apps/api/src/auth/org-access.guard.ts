import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { HIGH_RISK, STEP_UP_MAX_AGE_SECONDS, hasPermission, type Permission, type RoleName } from "@stewardsync/core";
import type { Request } from "express";
import { AuditService } from "../audit/audit.service";
import { PrismaService } from "../prisma/prisma.service";
import { PERMISSION_KEY } from "./require-permission.decorator";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Authorises organisation-scoped routes (`/orgs/:orgId/...`). Runs after
 * SessionGuard. A caller with no role in the organisation gets 404, so
 * organisation ids can't be probed; a member without the permission gets 403
 * and the denial is audited.
 */
@Injectable()
export class OrgAccessGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const permission = this.reflector.getAllAndOverride<Permission | undefined>(PERMISSION_KEY, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (!permission) throw new Error("OrgAccessGuard used on a route without @RequirePermission");

    const req = ctx.switchToHttp().getRequest<Request>();
    const principal = req.principal;
    const orgId = req.params["orgId"];
    if (!principal) throw new ForbiddenException();
    if (typeof orgId !== "string" || !UUID_RE.test(orgId)) throw new NotFoundException();

    const roles = await this.prisma.tenant(orgId, async (tx) => {
      const rows = await tx.roleAssignment.findMany({
        where: { portalUserId: principal.userId },
        select: { role: true },
      });
      return rows.map((r) => r.role as RoleName);
    });
    let support = false;
    if (roles.length === 0 && principal.isPlatformOwner) {
      // Platform staff only see an organisation while it has granted them time-limited, read-only access.
      const grant = await this.prisma.tenant(orgId, (tx) =>
        tx.supportAccessGrant.findFirst({ where: { portalUserId: principal.userId, revokedAt: null, expiresAt: { gt: new Date() } } }),
      );
      if (grant) {
        roles.push("read_only_auditor");
        support = true;
      }
    }
    if (roles.length === 0) throw new NotFoundException();

    if (!hasPermission(roles, permission)) {
      await this.audit.record(orgId, {
        actor: principal,
        action: `authz.denied`,
        result: "denied",
        detail: { permission, method: req.method, path: req.route?.path },
        ip: req.ip,
      });
      throw new ForbiddenException(`You need the "${permission}" permission for this.`);
    }

    if (HIGH_RISK.has(permission)) {
      const ageSeconds = (Date.now() - principal.authTime.getTime()) / 1000;
      if (ageSeconds > STEP_UP_MAX_AGE_SECONDS) {
        throw new ForbiddenException({ message: "Please sign in again to confirm this action.", code: "step_up_required" });
      }
    }

    req.orgContext = { organisationId: orgId, roles, permission, support };
    if (support && req.method !== "GET") throw new ForbiddenException("Support access is read-only.");
    return true;
  }
}
