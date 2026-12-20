import { BadRequestException, Body, ConflictException, Controller, Delete, Get, NotFoundException, Param, Post, Put, Req, UseGuards } from "@nestjs/common";
import type { Prisma } from "@stewardsync/db";
import type { Request } from "express";
import { z } from "zod";
import { AuditService } from "../audit/audit.service";
import { OrgAccessGuard } from "../auth/org-access.guard";
import { RequirePermission } from "../auth/require-permission.decorator";
import { SessionGuard } from "../auth/session.guard";
import { parse, UUID } from "../common/validate";
import { PrismaService } from "../prisma/prisma.service";

const ROLE = z.enum(["organisation_admin", "identity_admin", "group_manager", "helpdesk_operator", "read_only_auditor"]);
const InviteBody = z.object({ email: z.string().email().max(320), idp: z.enum(["entra", "google"]), role: ROLE }).strict();
const RolesBody = z.object({ roles: z.array(z.object({ role: ROLE, groupIds: z.array(z.string().max(200)).max(200).optional() }).strict()).max(5) }).strict();
const GrantBody = z.object({ portalUserEmail: z.string().email(), hours: z.number().int().min(1).max(72), reason: z.string().trim().min(5).max(500) }).strict();

/** Portal members, invitations and support access (brief section 6). */
@Controller("orgs/:orgId")
@UseGuards(SessionGuard, OrgAccessGuard)
export class MembersController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  @Get("members")
  @RequirePermission("roles.read")
  members(@Param("orgId") orgId: string) {
    return this.prisma.tenant(orgId, async (tx) => {
      const roles = await tx.roleAssignment.findMany({ include: { portalUser: { select: { id: true, email: true, displayName: true, idp: true, disabled: true } } } });
      const invites = await tx.portalInvite.findMany({ where: { acceptedAt: null }, orderBy: { createdAt: "desc" } });
      const byUser = new Map<string, { user: (typeof roles)[number]["portalUser"]; roles: { role: string; scope: unknown }[] }>();
      for (const r of roles) {
        const e = byUser.get(r.portalUserId) ?? { user: r.portalUser, roles: [] };
        e.roles.push({ role: r.role, scope: r.scope });
        byUser.set(r.portalUserId, e);
      }
      return { members: [...byUser.values()], invites };
    });
  }

  @Post("invites")
  @RequirePermission("roles.manage")
  async invite(@Param("orgId") orgId: string, @Body() body: unknown, @Req() req: Request) {
    const b = parse(InviteBody, body);
    return this.prisma.tenant(orgId, async (tx) => {
      const row = await tx.portalInvite.create({ data: { organisationId: orgId, idp: b.idp, email: b.email.toLowerCase(), role: b.role, createdBy: req.principal!.userId, expiresAt: new Date(Date.now() + 7 * 86400_000) } });
      await this.audit.record(orgId, { actor: req.principal!, action: "invite.create", result: "success", targetType: "invite", targetId: row.id, detail: { email: row.email, idp: b.idp, role: b.role }, ip: req.ip }, tx);
      return row;
    });
  }

  @Delete("invites/:inviteId")
  @RequirePermission("roles.manage")
  async revokeInvite(@Param("orgId") orgId: string, @Param("inviteId") inviteId: string, @Req() req: Request) {
    if (!UUID.test(inviteId)) throw new NotFoundException();
    return this.prisma.tenant(orgId, async (tx) => {
      const n = await tx.portalInvite.deleteMany({ where: { id: inviteId, acceptedAt: null } });
      if (!n.count) throw new NotFoundException();
      await this.audit.record(orgId, { actor: req.principal!, action: "invite.revoke", result: "success", targetType: "invite", targetId: inviteId, ip: req.ip }, tx);
      return { ok: true };
    });
  }

  /** Replace a member's roles. An empty list removes them from the organisation. */
  @Put("members/:userId/roles")
  @RequirePermission("roles.manage")
  async setRoles(@Param("orgId") orgId: string, @Param("userId") userId: string, @Body() body: unknown, @Req() req: Request) {
    if (!UUID.test(userId)) throw new NotFoundException();
    const b = parse(RolesBody, body);
    return this.prisma.tenant(orgId, async (tx) => {
      const before = await tx.roleAssignment.findMany({ where: { portalUserId: userId } });
      if (!before.length) throw new NotFoundException();
      const keepsAdmin = b.roles.some((r) => r.role === "organisation_admin");
      if (before.some((r) => r.role === "organisation_admin") && !keepsAdmin) {
        const admins = await tx.roleAssignment.count({ where: { role: "organisation_admin" } });
        if (admins <= 1) throw new ConflictException("This is the only organisation administrator. Make someone else an administrator first.");
      }
      if (new Set(b.roles.map((r) => r.role)).size !== b.roles.length) throw new BadRequestException("Each role can only be given once.");
      await tx.roleAssignment.deleteMany({ where: { portalUserId: userId } });
      for (const r of b.roles) {
        await tx.roleAssignment.create({ data: { organisationId: orgId, portalUserId: userId, role: r.role, scope: (r.role === "group_manager" && r.groupIds ? { groupIds: r.groupIds } : undefined) as Prisma.InputJsonValue | undefined } });
      }
      await this.audit.record(orgId, { actor: req.principal!, action: "roles.set", result: "success", targetType: "portal_user", targetId: userId, detail: { before: before.map((r) => r.role), after: b.roles }, ip: req.ip }, tx);
      return { ok: true };
    });
  }

  @Get("support-grants")
  @RequirePermission("roles.read")
  grants(@Param("orgId") orgId: string) {
    return this.prisma.tenant(orgId, (tx) => tx.supportAccessGrant.findMany({ orderBy: { createdAt: "desc" }, take: 50 }));
  }

  /** Let platform support see this organisation, read-only, for a limited time. */
  @Post("support-grants")
  @RequirePermission("support.manage")
  async grant(@Param("orgId") orgId: string, @Body() body: unknown, @Req() req: Request) {
    const b = parse(GrantBody, body);
    const staff = await this.prisma.client.$queryRaw<{ id: string }[]>`SELECT id FROM platform_staff_by_email(${b.portalUserEmail.toLowerCase()})`;
    if (!staff.length) throw new BadRequestException("That address doesn't belong to a member of the platform support team.");
    return this.prisma.tenant(orgId, async (tx) => {
      const row = await tx.supportAccessGrant.create({ data: { organisationId: orgId, portalUserId: staff[0]!.id, reason: b.reason, grantedBy: req.principal!.userId, expiresAt: new Date(Date.now() + b.hours * 3600_000) } });
      await this.audit.record(orgId, { actor: req.principal!, action: "support.grant", result: "success", targetType: "support_grant", targetId: row.id, detail: { staff: b.portalUserEmail, hours: b.hours, reason: b.reason }, ip: req.ip }, tx);
      return row;
    });
  }

  @Delete("support-grants/:grantId")
  @RequirePermission("support.manage")
  async revokeGrant(@Param("orgId") orgId: string, @Param("grantId") grantId: string, @Req() req: Request) {
    if (!UUID.test(grantId)) throw new NotFoundException();
    return this.prisma.tenant(orgId, async (tx) => {
      const n = await tx.supportAccessGrant.updateMany({ where: { id: grantId, revokedAt: null }, data: { revokedAt: new Date() } });
      if (!n.count) throw new NotFoundException();
      await this.audit.record(orgId, { actor: req.principal!, action: "support.revoke", result: "success", targetType: "support_grant", targetId: grantId, ip: req.ip }, tx);
      return { ok: true };
    });
  }
}
