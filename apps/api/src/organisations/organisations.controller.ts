import { BadRequestException, Body, Controller, Get, Param, Patch, Query, Req, UseGuards } from "@nestjs/common";
import type { Request } from "express";
import { z } from "zod";
import { AuditService } from "../audit/audit.service";
import { OrgAccessGuard } from "../auth/org-access.guard";
import { RequirePermission } from "../auth/require-permission.decorator";
import { SessionGuard } from "../auth/session.guard";
import { PrismaService } from "../prisma/prisma.service";

const UpdateOrganisation = z.object({ name: z.string().trim().min(2).max(120) }).strict();
const AuditQuery = z.object({ limit: z.coerce.number().int().min(1).max(200).default(50) });

@Controller("orgs/:orgId")
@UseGuards(SessionGuard, OrgAccessGuard)
export class OrganisationsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  @RequirePermission("organisation.read")
  async get(@Param("orgId") orgId: string) {
    return this.prisma.tenant(orgId, (tx) =>
      tx.organisation.findUniqueOrThrow({
        where: { id: orgId },
        select: { id: true, name: true, slug: true, status: true, createdAt: true },
      }),
    );
  }

  @Patch()
  @RequirePermission("organisation.update")
  async update(@Param("orgId") orgId: string, @Body() body: unknown, @Req() req: Request) {
    const parsed = UpdateOrganisation.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues.map((i) => i.message));
    return this.prisma.tenant(orgId, async (tx) => {
      const before = await tx.organisation.findUniqueOrThrow({ where: { id: orgId }, select: { name: true } });
      const after = await tx.organisation.update({
        where: { id: orgId },
        data: { name: parsed.data.name },
        select: { id: true, name: true, slug: true, status: true },
      });
      await this.audit.record(
        orgId,
        {
          actor: req.principal!,
          action: "organisation.update",
          result: "success",
          targetType: "organisation",
          targetId: orgId,
          detail: { before, after: { name: after.name } },
          ip: req.ip,
        },
        tx,
      );
      return after;
    });
  }

  @Get("audit")
  @RequirePermission("audit.read")
  async auditLog(@Param("orgId") orgId: string, @Query() query: unknown) {
    const { limit } = AuditQuery.parse(query);
    const rows = await this.prisma.tenant(orgId, (tx) =>
      tx.auditEvent.findMany({ orderBy: { at: "desc" }, take: limit }),
    );
    const userIds = [...new Set(rows.filter((r) => r.actorType === "portal_user" && r.actorId).map((r) => r.actorId!))];
    const users = userIds.length ? await this.prisma.client.portalUser.findMany({ where: { id: { in: userIds } }, select: { id: true, email: true, displayName: true } }) : [];
    const byId = new Map(users.map((u) => [u.id, u]));
    return rows.map((r) => ({ ...r, id: r.id.toString(), actor: r.actorType === "portal_user" && r.actorId ? (byId.get(r.actorId) ?? null) : null }));
  }
}
