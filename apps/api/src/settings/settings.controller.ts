import { BadRequestException, Body, Controller, Get, Param, Patch, Put, Req, UseGuards } from "@nestjs/common";
import type { Prisma } from "@stewardsync/db";
import { renderPattern } from "@stewardsync/engine";
import { validateCron } from "@stewardsync/runtime";
import type { Request } from "express";
import { z } from "zod";
import { AuditService } from "../audit/audit.service";
import { OrgAccessGuard } from "../auth/org-access.guard";
import { RequirePermission } from "../auth/require-permission.decorator";
import { SessionGuard } from "../auth/session.guard";
import { parse, requirePermission } from "../common/validate";
import { PrismaService } from "../prisma/prisma.service";

const authority = z.enum(["source", "cloud", "platform"]);
const SettingsBody = z
  .object({
    attributeAuthority: z.object({ firstName: authority, lastName: authority, displayName: authority, photo: authority, username: authority, aliases: authority, licences: authority }).partial().strict(),
    syncSchedule: z.array(z.string().max(60)).min(0).max(6),
    approvalMode: z.enum(["every_change", "automatic"]),
    massChangePercent: z.number().int().min(1).max(100),
    massChangeAbsolute: z.number().int().min(1).max(10000),
    offboardingAction: z.enum(["disable", "remove_access"]),
    offboardingGraceDays: z.number().int().min(0).max(90),
    emailWriteBack: z.boolean(),
    photoSync: z.boolean(),
    childrenEnabled: z.boolean(),
    notifyEmails: z.array(z.string().email()).max(10),
    retention: z.object({ auditDays: z.number().int().min(90).max(3650), runDays: z.number().int().min(30).max(3650) }).partial().strict(),
  })
  .partial()
  .strict();

const PolicyBody = z
  .object({
    provider: z.enum(["m365", "google"]),
    domain: z.string().regex(/^[a-z0-9.-]+\.[a-z]{2,}$/i),
    pattern: z.string().regex(/^[a-z{}._-]+$/i).max(60),
  })
  .strict();

@Controller("orgs/:orgId")
@UseGuards(SessionGuard, OrgAccessGuard)
export class SettingsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  @Get("settings")
  @RequirePermission("organisation.read")
  get(@Param("orgId") orgId: string) {
    return this.prisma.tenant(orgId, async (tx) => {
      const s = (await tx.organisationSettings.findUnique({ where: { organisationId: orgId } })) ?? (await tx.organisationSettings.create({ data: { organisationId: orgId } }));
      const policies = await tx.usernamePolicy.findMany();
      const clouds = await tx.cloudConnection.findMany({ select: { id: true, kind: true } });
      const kind = new Map(clouds.map((c) => [c.id, c.kind]));
      return { settings: s, usernamePolicies: policies.map((p) => ({ ...p, provider: kind.get(p.cloudConnectionId) ?? null })) };
    });
  }

  @Patch("settings")
  @RequirePermission("organisation.update")
  async update(@Param("orgId") orgId: string, @Body() body: unknown, @Req() req: Request) {
    const b = parse(SettingsBody, body);
    // Turning approvals off (or on) is a safety change: it needs the approvals
    // permission too, with a recent sign-in.
    if (b.approvalMode) requirePermission(req, "approvals.decide");
    if (b.syncSchedule) {
      const bad = b.syncSchedule.filter((c) => !validateCron(c));
      if (bad.length) throw new BadRequestException(`These schedules aren't valid (or run more often than every 30 minutes): ${bad.join(", ")}`);
    }
    return this.prisma.tenant(orgId, async (tx) => {
      const before = (await tx.organisationSettings.findUnique({ where: { organisationId: orgId } })) ?? (await tx.organisationSettings.create({ data: { organisationId: orgId } }));
      const data = {
        ...b,
        ...(b.attributeAuthority ? { attributeAuthority: { ...(before.attributeAuthority as object), ...b.attributeAuthority } as Prisma.InputJsonValue } : {}),
        ...(b.retention ? { retention: { ...(before.retention as object), ...b.retention } as Prisma.InputJsonValue } : {}),
      };
      const after = await tx.organisationSettings.update({ where: { organisationId: orgId }, data });
      await this.audit.record(orgId, { actor: req.principal!, action: "settings.update", result: "success", targetType: "organisation_settings", targetId: orgId, detail: { changes: b }, ip: req.ip }, tx);
      return after;
    });
  }

  /** Username pattern for new accounts. Existing accounts are never renamed (brief 2.2). */
  @Put("username-policies")
  @RequirePermission("organisation.update")
  async putPolicy(@Param("orgId") orgId: string, @Body() body: unknown, @Req() req: Request) {
    const b = parse(PolicyBody, body);
    const example = renderPattern(b.pattern, "Mary-Jane", "O'Neill");
    if (!example) throw new BadRequestException("That pattern doesn't produce a username. Use tokens like {first}, {last}, {f} and {l}.");
    return this.prisma.tenant(orgId, async (tx) => {
      const cloud = await tx.cloudConnection.findFirst({ where: { kind: b.provider } });
      if (!cloud) throw new BadRequestException("Connect that service first.");
      const existing = await tx.usernamePolicy.findFirst({ where: { cloudConnectionId: cloud.id, isDefault: true } });
      const row = existing
        ? await tx.usernamePolicy.update({ where: { id: existing.id }, data: { domain: b.domain.toLowerCase(), pattern: b.pattern } })
        : await tx.usernamePolicy.create({ data: { organisationId: orgId, cloudConnectionId: cloud.id, domain: b.domain.toLowerCase(), pattern: b.pattern } });
      await this.audit.record(orgId, { actor: req.principal!, action: "username_policy.save", result: "success", targetType: "username_policy", targetId: row.id, detail: b, ip: req.ip }, tx);
      return { ...row, example: `${example}@${row.domain}` };
    });
  }
}
