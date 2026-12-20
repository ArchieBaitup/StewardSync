import { Body, Controller, ForbiddenException, Get, NotFoundException, Param, Post, Req, UseGuards } from "@nestjs/common";
import type { Permission } from "@stewardsync/core";
import { IntegrationError } from "@stewardsync/integrations";
import { createActionRun, isPortalAction, revealCredential, type PortalAction } from "@stewardsync/runtime";
import type { Request } from "express";
import { z } from "zod";
import { AuditService } from "../audit/audit.service";
import { OrgAccessGuard } from "../auth/org-access.guard";
import { RequirePermission } from "../auth/require-permission.decorator";
import { SessionGuard } from "../auth/session.guard";
import { parse, requirePermission, UUID } from "../common/validate";
import { PrismaService } from "../prisma/prisma.service";
import { RuntimeService } from "../runtime/runtime.service";

/** The permission each portal action needs (brief sections 13-14). */
export const ACTION_PERMISSION: Record<PortalAction, Permission> = {
  disable_user: "identity.disable",
  enable_user: "identity.enable",
  add_alias: "identity.aliases.manage",
  remove_alias: "identity.aliases.manage",
  add_group_member: "groups.manage",
  remove_group_member: "groups.manage",
  assign_licence: "licences.manage",
  remove_licence: "licences.manage",
  reset_password: "identity.password.reset",
  revoke_sessions: "identity.sessions.revoke",
  google_sign_out: "identity.sessions.revoke",
  create_tap: "mfa.manage",
  remove_auth_method: "mfa.manage",
  google_2sv_off: "mfa.manage",
  google_backup_codes: "mfa.manage",
};

const ActionBody = z
  .object({
    action: z.string().refine(isPortalAction, "Unknown action"),
    params: z.record(z.string(), z.string().max(320)).default({}),
    reason: z.string().trim().max(500).optional(),
  })
  .strict();

@Controller("orgs/:orgId")
@UseGuards(SessionGuard, OrgAccessGuard)
export class ActionsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly runtime: RuntimeService,
    private readonly audit: AuditService,
  ) {}

  /** Queue an action on one account. It runs straight away in the background. */
  @Post("identities/:identityId/actions")
  @RequirePermission("people.read")
  async act(@Param("orgId") orgId: string, @Param("identityId") identityId: string, @Body() body: unknown, @Req() req: Request) {
    if (!UUID.test(identityId)) throw new NotFoundException();
    const b = parse(ActionBody, body);
    const action = b.action as PortalAction;
    requirePermission(req, ACTION_PERMISSION[action]);
    if (action === "add_group_member" || action === "remove_group_member") await this.checkGroupScope(orgId, req, b.params.groupId);
    if ((action === "disable_user" || action === "remove_auth_method" || action === "google_2sv_off") && !b.reason) {
      throw new ForbiddenException("Give a reason for this action. It goes in the audit log.");
    }
    const run = await createActionRun(this.prisma.client, orgId, { action, cloudIdentityId: identityId, params: b.params, requestedBy: req.principal!.userId, ...(b.reason ? { reason: b.reason } : {}) });
    await this.runtime.enqueue({ organisationId: orgId, runId: run.id, type: "action" });
    await this.audit.record(orgId, { actor: req.principal!, action: `action.request.${action}`, result: "success", targetType: "cloud_identity", targetId: identityId, detail: { params: b.params, reason: b.reason, runId: run.id }, ip: req.ip });
    return { runId: run.id };
  }

  /** Current authentication methods (Microsoft 365), read live for the MFA reset screen. */
  @Get("identities/:identityId/auth-methods")
  @RequirePermission("mfa.manage")
  async authMethods(@Param("orgId") orgId: string, @Param("identityId") identityId: string) {
    if (!UUID.test(identityId)) throw new NotFoundException();
    const { ident, clients } = await this.prisma.tenant(orgId, async (tx) => ({ ident: await tx.cloudIdentity.findUnique({ where: { id: identityId } }), clients: await this.runtime.clients(tx, orgId) }));
    if (!ident) throw new NotFoundException();
    if (ident.provider !== "m365") throw new IntegrationError("Google Workspace doesn't list individual sign-in methods. Use \"Turn off 2-Step Verification\" or backup codes instead.", "bad_request");
    if (!clients.m365) throw new IntegrationError("Microsoft 365 isn't connected.", "not_connected");
    return clients.m365.listAuthMethods(ident.externalId);
  }

  /** Credentials waiting to be handed over. Secrets are never listed. */
  @Get("credentials")
  @RequirePermission("credentials.reveal")
  credentials(@Param("orgId") orgId: string) {
    return this.prisma.tenant(orgId, (tx) =>
      tx.credentialHandover.findMany({
        where: { secretEnc: { not: null }, revealedAt: null, expiresAt: { gt: new Date() } },
        select: { id: true, personId: true, provider: true, kind: true, username: true, expiresAt: true, createdAt: true },
        orderBy: { createdAt: "desc" },
      }),
    );
  }

  /** Show a credential once. It's wiped as it's shown, and the reveal is audited. */
  @Post("credentials/:credentialId/reveal")
  @RequirePermission("credentials.reveal")
  reveal(@Param("orgId") orgId: string, @Param("credentialId") credentialId: string, @Req() req: Request) {
    if (!UUID.test(credentialId)) throw new NotFoundException();
    return revealCredential(this.prisma.client, this.runtime.platform.keyRing, orgId, credentialId, req.principal!.userId);
  }

  /** Group managers can be limited to particular groups by their role scope. */
  private async checkGroupScope(orgId: string, req: Request, groupId: string | undefined) {
    const roles = req.orgContext!.roles;
    if (roles.includes("organisation_admin") || roles.includes("identity_admin")) return;
    const scoped = await this.prisma.tenant(orgId, (tx) => tx.roleAssignment.findMany({ where: { portalUserId: req.principal!.userId, role: "group_manager" } }));
    const allowed = scoped.flatMap((r) => (r.scope as { groupIds?: string[] } | null)?.groupIds ?? ["*"]);
    if (allowed.includes("*")) return;
    if (!groupId || !allowed.includes(groupId)) throw new ForbiddenException("You can only manage the groups you've been given.");
  }
}
