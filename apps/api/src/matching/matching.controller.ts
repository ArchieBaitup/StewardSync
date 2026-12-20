import { BadRequestException, Body, ConflictException, Controller, Get, NotFoundException, Param, Post, Query, Req, UseGuards } from "@nestjs/common";
import type { TenantTx } from "@stewardsync/db";
import type { Request } from "express";
import { z } from "zod";
import { AuditService } from "../audit/audit.service";
import { OrgAccessGuard } from "../auth/org-access.guard";
import { RequirePermission } from "../auth/require-permission.decorator";
import { SessionGuard } from "../auth/session.guard";
import { parse, UUID } from "../common/validate";
import { PrismaService } from "../prisma/prisma.service";

const LinkBody = z.object({ personId: z.string().regex(UUID), cloudIdentityId: z.string().regex(UUID), reason: z.string().trim().max(500).optional() }).strict();
const UnlinkBody = z.object({ cloudIdentityId: z.string().regex(UUID), reason: z.string().trim().max(500).optional() }).strict();

/**
 * Matching centre (brief section 9). Linking never changes anything in the
 * cloud directory; it only records that an existing account belongs to a person.
 */
@Controller("orgs/:orgId/matching")
@UseGuards(SessionGuard, OrgAccessGuard)
export class MatchingController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  @RequirePermission("people.read")
  async list(@Param("orgId") orgId: string, @Query() query: unknown) {
    const q = parse(z.object({ status: z.enum(["suggested", "active", "rejected", "unlinked"]).default("suggested"), take: z.coerce.number().int().min(1).max(500).default(200) }), query);
    return this.prisma.tenant(orgId, async (tx) => {
      const links = await tx.identityLink.findMany({ where: { status: q.status }, orderBy: [{ confidence: "desc" }, { createdAt: "asc" }], take: q.take });
      const [people, identities] = await Promise.all([
        tx.person.findMany({ where: { id: { in: links.map((l) => l.personId) } }, include: { sourceRecords: { where: { recordType: "contact" }, select: { firstName: true, lastName: true, email: true, externalId: true } } } }),
        tx.cloudIdentity.findMany({ where: { id: { in: links.map((l) => l.cloudIdentityId) } }, select: { id: true, provider: true, username: true, primaryEmail: true, aliases: true, displayName: true, accountEnabled: true, personId: true } }),
      ]);
      const p = new Map(people.map((x) => [x.id, x]));
      const i = new Map(identities.map((x) => [x.id, x]));
      return links.map((l) => ({ ...l, person: p.get(l.personId) ?? null, identity: i.get(l.cloudIdentityId) ?? null }));
    });
  }

  @Post(":linkId/approve")
  @RequirePermission("identity.link")
  approve(@Param("orgId") orgId: string, @Param("linkId") linkId: string, @Req() req: Request) {
    return this.decide(orgId, linkId, req, true);
  }

  @Post(":linkId/reject")
  @RequirePermission("identity.link")
  reject(@Param("orgId") orgId: string, @Param("linkId") linkId: string, @Req() req: Request) {
    return this.decide(orgId, linkId, req, false);
  }

  /** Link an account to a person by hand (e.g. "Admin Kidz Klub" → the volunteer who uses it). */
  @Post("link")
  @RequirePermission("identity.link")
  async link(@Param("orgId") orgId: string, @Body() body: unknown, @Req() req: Request) {
    const b = parse(LinkBody, body);
    return this.prisma.tenant(orgId, async (tx) => {
      const [person, ident] = await Promise.all([tx.person.findUnique({ where: { id: b.personId } }), tx.cloudIdentity.findUnique({ where: { id: b.cloudIdentityId } })]);
      if (!person || !ident) throw new NotFoundException();
      await this.activate(tx, orgId, b.personId, b.cloudIdentityId, req.principal!.userId, b.reason ?? "Linked by an administrator", "admin");
      await this.audit.record(orgId, { actor: req.principal!, action: "identity.link", result: "success", targetType: "cloud_identity", targetId: ident.id, detail: { personId: person.id, username: ident.username, reason: b.reason }, ip: req.ip }, tx);
      return { ok: true };
    });
  }

  /**
   * Unlink: StewardSync stops managing the account and won't link the pair
   * again automatically. The account itself is not changed.
   */
  @Post("unlink")
  @RequirePermission("identity.link")
  async unlink(@Param("orgId") orgId: string, @Body() body: unknown, @Req() req: Request) {
    const b = parse(UnlinkBody, body);
    return this.prisma.tenant(orgId, async (tx) => {
      const ident = await tx.cloudIdentity.findUnique({ where: { id: b.cloudIdentityId } });
      if (!ident?.personId) throw new BadRequestException("That account isn't linked to anyone.");
      const personId = ident.personId;
      await tx.identityLink.upsert({
        where: { organisationId_personId_cloudIdentityId: { organisationId: orgId, personId, cloudIdentityId: ident.id } },
        create: { organisationId: orgId, personId, cloudIdentityId: ident.id, method: "admin", status: "unlinked", decidedBy: req.principal!.userId, decidedAt: new Date(), reason: b.reason ?? null },
        update: { status: "unlinked", decidedBy: req.principal!.userId, decidedAt: new Date(), reason: b.reason ?? null },
      });
      await tx.cloudIdentity.update({ where: { id: ident.id }, data: { personId: null } });
      const released = await tx.managedResource.deleteMany({ where: { provider: ident.provider, subjectRef: ident.externalId } });
      await this.audit.record(orgId, { actor: req.principal!, action: "identity.unlink", result: "success", targetType: "cloud_identity", targetId: ident.id, detail: { personId, username: ident.username, releasedResources: released.count, reason: b.reason }, ip: req.ip }, tx);
      return { ok: true, releasedResources: released.count };
    });
  }

  private async decide(orgId: string, linkId: string, req: Request, approve: boolean) {
    if (!UUID.test(linkId)) throw new NotFoundException();
    return this.prisma.tenant(orgId, async (tx) => {
      const l = await tx.identityLink.findUnique({ where: { id: linkId } });
      if (!l) throw new NotFoundException();
      if (l.status !== "suggested") throw new ConflictException("This suggestion has already been decided.");
      if (approve) await this.activate(tx, orgId, l.personId, l.cloudIdentityId, req.principal!.userId, l.reason ?? "Suggestion approved", l.method);
      else await tx.identityLink.update({ where: { id: l.id }, data: { status: "rejected", decidedBy: req.principal!.userId, decidedAt: new Date() } });
      await this.audit.record(orgId, { actor: req.principal!, action: approve ? "identity.suggestion.approve" : "identity.suggestion.reject", result: "success", targetType: "identity_link", targetId: l.id, detail: { personId: l.personId, cloudIdentityId: l.cloudIdentityId, confidence: l.confidence }, ip: req.ip }, tx);
      return { ok: true };
    });
  }

  private async activate(tx: TenantTx, orgId: string, personId: string, cloudIdentityId: string, by: string, reason: string, method: "admin" | string) {
    const ident = await tx.cloudIdentity.findUniqueOrThrow({ where: { id: cloudIdentityId } });
    if (ident.personId && ident.personId !== personId) throw new ConflictException("That account is already linked to someone else. Unlink it first.");
    const sameProvider = await tx.cloudIdentity.findFirst({ where: { personId, provider: ident.provider, id: { not: ident.id } } });
    if (sameProvider) throw new ConflictException(`This person already has a linked ${ident.provider === "m365" ? "Microsoft 365" : "Google"} account (${sameProvider.username}). Unlink it first.`);
    await tx.identityLink.upsert({
      where: { organisationId_personId_cloudIdentityId: { organisationId: orgId, personId, cloudIdentityId } },
      create: { organisationId: orgId, personId, cloudIdentityId, method: method === "suggested" ? "admin" : (method as "admin"), status: "active", decidedBy: by, decidedAt: new Date(), reason },
      update: { status: "active", decidedBy: by, decidedAt: new Date(), reason },
    });
    // Any other open suggestion for this account is now moot.
    await tx.identityLink.updateMany({ where: { cloudIdentityId, status: "suggested", personId: { not: personId } }, data: { status: "rejected", decidedBy: by, decidedAt: new Date(), reason: "Account linked to someone else" } });
    await tx.cloudIdentity.update({ where: { id: cloudIdentityId }, data: { personId } });
  }
}
