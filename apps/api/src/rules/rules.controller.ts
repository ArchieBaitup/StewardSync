import { BadRequestException, Body, Controller, Delete, Get, NotFoundException, Param, Patch, Post, Req, UseGuards } from "@nestjs/common";
import type { Prisma } from "@stewardsync/db";
import { ruleApplies, validateRule, type EngineRule } from "@stewardsync/engine";
import { loadPeople } from "@stewardsync/runtime";
import type { Request } from "express";
import { z } from "zod";
import { AuditService } from "../audit/audit.service";
import { OrgAccessGuard } from "../auth/org-access.guard";
import { RequirePermission } from "../auth/require-permission.decorator";
import { SessionGuard } from "../auth/session.guard";
import { parse, UUID } from "../common/validate";
import { PrismaService } from "../prisma/prisma.service";

const provider = z.enum(["m365", "google"]);
const Condition = z.discriminatedUnion("type", [
  z.object({ type: z.literal("tag"), tagId: z.string().min(1).max(40), op: z.enum(["has", "lacks"]) }).strict(),
  z.object({ type: z.literal("attribute"), field: z.enum(["email", "firstName", "lastName", "siteId"]), op: z.enum(["equals", "contains", "ends_with", "present", "absent"]), value: z.string().max(200).optional() }).strict(),
  z.object({ type: z.literal("has_login_user") }).strict(),
]);
const Action = z.discriminatedUnion("type", [
  z.object({ type: z.literal("ensure_account"), provider, createIfMissing: z.boolean(), orgUnitPath: z.string().regex(/^\/[^\n]{0,200}$/).optional(), usageLocation: z.string().regex(/^[A-Z]{2}$/).optional(), requireApproval: z.boolean().optional() }).strict(),
  z.object({ type: z.literal("assign_licence"), provider, skuId: z.string().min(1).max(100) }).strict(),
  z.object({ type: z.literal("add_to_group"), provider, groupId: z.string().min(1).max(200) }).strict(),
  z.object({ type: z.literal("add_alias"), provider, pattern: z.string().regex(/^[^@\s]*\{[a-z]+\}[^@\s]*@[a-z0-9.-]+\.[a-z]{2,}$/i) }).strict(),
  z.object({ type: z.literal("sync_photo"), provider }).strict(),
  z.object({ type: z.literal("sync_calendar"), provider }).strict(),
  z.object({ type: z.literal("write_back_email"), provider }).strict(),
  z.object({ type: z.literal("provision_onedrive") }).strict(),
  z.object({ type: z.literal("notify"), message: z.string().min(1).max(500) }).strict(),
]);
const RuleBody = z
  .object({
    name: z.string().trim().min(2).max(120),
    description: z.string().trim().max(1000).nullable().optional(),
    priority: z.number().int().min(0).max(10000).default(100),
    enabled: z.boolean().default(true),
    conditions: z.object({ all: z.array(Condition).max(20).optional(), any: z.array(Condition).max(20).optional(), none: z.array(Condition).max(20).optional() }).strict(),
    actions: z.array(Action).min(1).max(30),
  })
  .strict();

/** Automation rules: "if a person matches these conditions, they get these things" (brief section 10). */
@Controller("orgs/:orgId/rules")
@UseGuards(SessionGuard, OrgAccessGuard)
export class RulesController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  @RequirePermission("rules.read")
  list(@Param("orgId") orgId: string) {
    return this.prisma.tenant(orgId, (tx) => tx.rule.findMany({ orderBy: [{ priority: "asc" }, { name: "asc" }] }));
  }

  @Post()
  @RequirePermission("rules.manage")
  async create(@Param("orgId") orgId: string, @Body() body: unknown, @Req() req: Request) {
    const b = this.validate(body);
    return this.prisma.tenant(orgId, async (tx) => {
      const row = await tx.rule.create({ data: { organisationId: orgId, ...b, description: b.description ?? null, conditions: b.conditions as Prisma.InputJsonValue, actions: b.actions as Prisma.InputJsonValue, updatedBy: req.principal!.userId } });
      await this.audit.record(orgId, { actor: req.principal!, action: "rule.create", result: "success", targetType: "rule", targetId: row.id, detail: { rule: b }, ip: req.ip }, tx);
      return row;
    });
  }

  @Patch(":ruleId")
  @RequirePermission("rules.manage")
  async update(@Param("orgId") orgId: string, @Param("ruleId") ruleId: string, @Body() body: unknown, @Req() req: Request) {
    if (!UUID.test(ruleId)) throw new NotFoundException();
    return this.prisma.tenant(orgId, async (tx) => {
      const before = await tx.rule.findUnique({ where: { id: ruleId } });
      if (!before) throw new NotFoundException();
      const b = this.validate({ name: before.name, description: before.description, priority: before.priority, enabled: before.enabled, conditions: before.conditions, actions: before.actions, ...(body as object) });
      const row = await tx.rule.update({ where: { id: ruleId }, data: { ...b, description: b.description ?? null, conditions: b.conditions as Prisma.InputJsonValue, actions: b.actions as Prisma.InputJsonValue, version: { increment: 1 }, updatedBy: req.principal!.userId } });
      await this.audit.record(orgId, { actor: req.principal!, action: "rule.update", result: "success", targetType: "rule", targetId: ruleId, detail: { before: { ...before, createdAt: undefined, updatedAt: undefined }, after: b }, ip: req.ip }, tx);
      return row;
    });
  }

  /**
   * Deleting a rule releases what it owned in the ledger: those resources
   * are left as they are and simply become unmanaged.
   */
  @Delete(":ruleId")
  @RequirePermission("rules.manage")
  async remove(@Param("orgId") orgId: string, @Param("ruleId") ruleId: string, @Req() req: Request) {
    if (!UUID.test(ruleId)) throw new NotFoundException();
    return this.prisma.tenant(orgId, async (tx) => {
      const r = await tx.rule.findUnique({ where: { id: ruleId } });
      if (!r) throw new NotFoundException();
      const released = await tx.managedResource.updateMany({ where: { ownerType: "rule", ownerId: ruleId }, data: { ownerType: "manual", ownerId: null } });
      await tx.rule.delete({ where: { id: ruleId } });
      await this.audit.record(orgId, { actor: req.principal!, action: "rule.delete", result: "success", targetType: "rule", targetId: ruleId, detail: { name: r.name, released: released.count }, ip: req.ip }, tx);
      return { ok: true, released: released.count };
    });
  }

  /** Who a (draft) rule would apply to right now. Runs no changes. */
  @Post("preview")
  @RequirePermission("rules.read")
  async preview(@Param("orgId") orgId: string, @Body() body: unknown) {
    const b = this.validate(body);
    const people = await this.prisma.tenant(orgId, (tx) => loadPeople(tx));
    const rule: EngineRule = { id: "preview", name: b.name, priority: b.priority, enabled: true, conditions: b.conditions as EngineRule["conditions"], actions: b.actions as EngineRule["actions"] };
    const matched = people.filter((p) => p.status === "managed" && ruleApplies(rule, p));
    return { matched: matched.length, total: people.length, sample: matched.slice(0, 50).map((p) => ({ personId: p.personId, displayName: p.displayName })) };
  }

  private validate(body: unknown) {
    const b = parse(RuleBody, body);
    const errors = validateRule(b);
    if (errors.length) throw new BadRequestException(errors);
    return b;
  }
}
