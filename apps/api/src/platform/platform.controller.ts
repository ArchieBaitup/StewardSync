import { BadRequestException, Body, CanActivate, Controller, ExecutionContext, ForbiddenException, Get, Inject, Injectable, NotFoundException, Param, Post, Req, UseGuards } from "@nestjs/common";
import { APP_CONFIG, type AppConfig } from "../config";
import { ConsentLinkBody, issueConsentLink } from "../integrations/consent-links";
import type { Request } from "express";
import { z } from "zod";
import { AuditService } from "../audit/audit.service";
import { SessionGuard } from "../auth/session.guard";
import { parse, UUID } from "../common/validate";
import { PrismaService } from "../prisma/prisma.service";

/** Platform console: only platform owners, and only aggregated, non-personal data. */
@Injectable()
export class PlatformOwnerGuard implements CanActivate {
  canActivate(ctx: ExecutionContext): boolean {
    const req = ctx.switchToHttp().getRequest<Request>();
    if (!req.principal?.isPlatformOwner) throw new ForbiddenException("Platform console access is limited to platform owners.");
    return true;
  }
}

const CreateOrg = z
  .object({
    name: z.string().trim().min(2).max(120),
    slug: z.string().regex(/^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/),
    adminEmail: z.string().email(),
    idp: z.enum(["entra", "google"]),
  })
  .strict();

interface OverviewRow {
  organisation_id: string;
  name: string;
  slug: string;
  status: string;
  created_at: Date;
  people: bigint;
  cloud_identities: bigint;
  last_run_status: string | null;
  last_run_at: Date | null;
  failed_runs_7d: bigint;
  source_health: string | null;
  pending_approvals: bigint;
}

@Controller("platform")
@UseGuards(SessionGuard, PlatformOwnerGuard)
export class PlatformController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  @Get("organisations")
  async overview() {
    const rows = await this.prisma.client.$queryRaw<OverviewRow[]>`SELECT * FROM platform_overview()`;
    return rows.map((r) => ({
      id: r.organisation_id,
      name: r.name,
      slug: r.slug,
      status: r.status,
      createdAt: r.created_at,
      people: Number(r.people),
      cloudIdentities: Number(r.cloud_identities),
      lastRunStatus: r.last_run_status,
      lastRunAt: r.last_run_at,
      failedRuns7d: Number(r.failed_runs_7d),
      sourceHealth: r.source_health,
      pendingApprovals: Number(r.pending_approvals),
    }));
  }

  @Post("organisations")
  async create(@Body() body: unknown, @Req() req: Request) {
    const b = parse(CreateOrg, body);
    let id: string;
    try {
      const rows = await this.prisma.client.$queryRaw<{ id: string }[]>`SELECT platform_create_organisation(${b.name}, ${b.slug}, ${b.adminEmail}, ${b.idp}) AS id`;
      id = rows[0]!.id;
    } catch (e) {
      if (/unique|duplicate/i.test((e as Error).message)) throw new BadRequestException("That slug is already taken.");
      throw e;
    }
    await this.audit.record(id, { actor: req.principal!, action: "organisation.create", result: "success", targetType: "organisation", targetId: id, detail: { slug: b.slug, invitedAdmin: { idp: b.idp, email: b.adminEmail.toLowerCase() } }, ip: req.ip });
    return { id };
  }

  /** Suspend pauses all syncing and actions; reactivate resumes. Data is kept either way. */
  @Post("organisations/:orgId/status")
  async setStatus(@Param("orgId") orgId: string, @Body() body: unknown, @Req() req: Request) {
    if (!UUID.test(orgId)) throw new NotFoundException();
    const b = parse(z.object({ status: z.enum(["active", "suspended", "offboarding"]), reason: z.string().trim().min(3).max(500) }).strict(), body);
    await this.prisma.client.$executeRaw`SELECT platform_set_organisation_status(${orgId}::uuid, ${b.status}::"OrganisationStatus")`;
    await this.audit.record(orgId, { actor: req.principal!, action: "organisation.status", result: "success", targetType: "organisation", targetId: orgId, detail: b, ip: req.ip });
    return { ok: true };
  }

  /** A Microsoft 365 admin consent link to send a new customer's IT admin. */
  @Post("organisations/:orgId/m365-consent-link")
  async consentLink(@Param("orgId") orgId: string, @Body() body: unknown, @Req() req: Request) {
    if (!UUID.test(orgId)) throw new NotFoundException();
    const b = parse(ConsentLinkBody, body ?? {});
    return this.prisma.tenant(orgId, async (tx) => {
      const org = await tx.organisation.findUnique({ where: { id: orgId } });
      if (!org) throw new NotFoundException();
      return issueConsentLink(tx, this.audit, this.config, orgId, b, req);
    });
  }
}
