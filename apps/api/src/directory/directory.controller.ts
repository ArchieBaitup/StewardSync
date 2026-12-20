import { BadRequestException, Body, Controller, Delete, Get, NotFoundException, Param, Patch, Post, Req, UseGuards } from "@nestjs/common";
import type { Request } from "express";
import { z } from "zod";
import { AuditService } from "../audit/audit.service";
import { OrgAccessGuard } from "../auth/org-access.guard";
import { RequirePermission } from "../auth/require-permission.decorator";
import { SessionGuard } from "../auth/session.guard";
import { parse, UUID } from "../common/validate";
import { PrismaService } from "../prisma/prisma.service";

const MappingBody = z
  .object({
    sourceTagExternalId: z.string().min(1).max(40),
    provider: z.enum(["m365", "google"]),
    cloudGroupExternalId: z.string().min(1).max(200).nullable().default(null),
    // Two-way sync is switched off (D12); the source always wins.
    direction: z.enum(["source_to_cloud", "cloud_to_source", "manual"]).default("source_to_cloud"),
    createMissing: z.boolean().default(false),
    groupName: z.string().trim().min(2).max(120).nullable().default(null),
    groupType: z.enum(["security", "m365", "google"]).nullable().default(null),
    enabled: z.boolean().default(true),
  })
  .strict()
  .superRefine((m, ctx) => {
    if (!m.cloudGroupExternalId && !(m.createMissing && m.groupName)) ctx.addIssue({ code: "custom", message: "Pick a group, or choose to create one and give it a name." });
  });

/** Source tags, cloud groups and the mappings between them (brief section 11). */
@Controller("orgs/:orgId")
@UseGuards(SessionGuard, OrgAccessGuard)
export class DirectoryController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  @Get("tags")
  @RequirePermission("groups.read")
  tags(@Param("orgId") orgId: string) {
    return this.prisma.tenant(orgId, async (tx) => {
      const tags = await tx.sourceTag.findMany({ orderBy: { name: "asc" } });
      return tags.map(({ memberIds, ...t }) => ({ ...t, members: memberIds.length }));
    });
  }

  @Get("groups")
  @RequirePermission("groups.read")
  groups(@Param("orgId") orgId: string) {
    return this.prisma.tenant(orgId, async (tx) => {
      const groups = await tx.cloudGroup.findMany({ orderBy: [{ provider: "asc" }, { name: "asc" }] });
      return groups.map(({ memberIds, ...g }) => ({ ...g, members: memberIds.length }));
    });
  }

  @Get("mappings")
  @RequirePermission("groups.read")
  mappings(@Param("orgId") orgId: string) {
    return this.prisma.tenant(orgId, (tx) => tx.tagGroupMapping.findMany({ orderBy: { createdAt: "asc" } }));
  }

  @Post("mappings")
  @RequirePermission("groups.manage")
  async create(@Param("orgId") orgId: string, @Body() body: unknown, @Req() req: Request) {
    const b = parse(MappingBody, body);
    return this.prisma.tenant(orgId, async (tx) => {
      await this.check(tx, b);
      const row = await tx.tagGroupMapping.create({ data: { organisationId: orgId, ...b } });
      await this.audit.record(orgId, { actor: req.principal!, action: "mapping.create", result: "success", targetType: "mapping", targetId: row.id, detail: b, ip: req.ip }, tx);
      return row;
    });
  }

  @Patch("mappings/:id")
  @RequirePermission("groups.manage")
  async update(@Param("orgId") orgId: string, @Param("id") id: string, @Body() body: unknown, @Req() req: Request) {
    if (!UUID.test(id)) throw new NotFoundException();
    return this.prisma.tenant(orgId, async (tx) => {
      const before = await tx.tagGroupMapping.findUnique({ where: { id } });
      if (!before) throw new NotFoundException();
      const { id: _i, organisationId: _o, createdAt: _c, ...rest } = before;
      const b = parse(MappingBody, { ...rest, ...(body as object) });
      await this.check(tx, b);
      const row = await tx.tagGroupMapping.update({ where: { id }, data: b });
      await this.audit.record(orgId, { actor: req.principal!, action: "mapping.update", result: "success", targetType: "mapping", targetId: id, detail: { before: rest, after: b }, ip: req.ip }, tx);
      return row;
    });
  }

  /**
   * Deleting a mapping stops managing those memberships; it never removes
   * anyone. The ledger entries it owned are released.
   */
  @Delete("mappings/:id")
  @RequirePermission("groups.manage")
  async remove(@Param("orgId") orgId: string, @Param("id") id: string, @Req() req: Request) {
    if (!UUID.test(id)) throw new NotFoundException();
    return this.prisma.tenant(orgId, async (tx) => {
      const m = await tx.tagGroupMapping.findUnique({ where: { id } });
      if (!m) throw new NotFoundException();
      const released = await tx.managedResource.deleteMany({ where: { ownerType: "mapping", ownerId: id } });
      await tx.tagGroupMapping.delete({ where: { id } });
      await this.audit.record(orgId, { actor: req.principal!, action: "mapping.delete", result: "success", targetType: "mapping", targetId: id, detail: { mapping: m, released: released.count }, ip: req.ip }, tx);
      return { ok: true, released: released.count };
    });
  }

  private async check(tx: Parameters<Parameters<PrismaService["tenant"]>[1]>[0], b: z.infer<typeof MappingBody>) {
    const tag = await tx.sourceTag.findFirst({ where: { externalId: b.sourceTagExternalId } });
    if (!tag) throw new BadRequestException("That tag hasn't been imported. Run a sync first.");
    if (tag.isSmart && b.direction === "cloud_to_source") {
      throw new BadRequestException(`"${tag.name}" is a smart tag, so StewardSync can't add people to it. Use "source to cloud" instead.`);
    }
    if (b.cloudGroupExternalId) {
      const g = await tx.cloudGroup.findFirst({ where: { provider: b.provider, externalId: b.cloudGroupExternalId } });
      if (!g) throw new BadRequestException("That group isn't in the directory.");
      if (g.isDynamic) throw new BadRequestException(`"${g.name}" has dynamic membership, so its members can't be set directly.`);
    }
  }
}
