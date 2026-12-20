import { BadRequestException, Body, Controller, Delete, Get, Inject, Param, Post, Put, Patch, Query, Req, Res, UseGuards } from "@nestjs/common";
import type { Prisma } from "@stewardsync/db";
import { ChurchSuiteClient, GOOGLE_CALENDAR_SCOPE, GOOGLE_SCOPES, GoogleClient, IntegrationError, M365_PERMISSIONS, M365Client, m365AdminConsentUrl } from "@stewardsync/integrations";
import type { Request, Response } from "express";
import { z } from "zod";
import { AuditService } from "../audit/audit.service";
import { Sealer } from "../auth/oidc/sealed-cookie";
import { OrgAccessGuard } from "../auth/org-access.guard";
import { RequirePermission } from "../auth/require-permission.decorator";
import { SessionGuard } from "../auth/session.guard";
import { parse, UUID } from "../common/validate";
import { APP_CONFIG, type AppConfig } from "../config";
import { PrismaService } from "../prisma/prisma.service";
import { RuntimeService } from "../runtime/runtime.service";

const SourceBody = z
  .object({
    kind: z.enum(["charitysuite", "churchsuite"]),
    clientId: z.string().trim().min(4).max(200),
    /** Omit to keep the stored secret (e.g. when only toggling write access). */
    clientSecret: z.string().min(8).max(500).optional(),
    writeEnabled: z.boolean().default(false),
  })
  .strict();

const CloudPatch = z
  .object({
    features: z.array(z.enum(["exchange", "photos", "mfa", "calendar", "onedrive"])).optional(),
    defaultUsageLocation: z.string().regex(/^[A-Z]{2}$/).optional(),
    sharepointAdminUrl: z.string().regex(/^https:\/\/[a-z0-9-]+-admin\.sharepoint\.com\/?$/i).nullable().optional(),
  })
  .strict();

const GoogleBody = z
  .object({
    customerId: z.string().regex(/^(my_customer|C[0-9a-z]{6,12})$/i).default("my_customer"),
    adminEmail: z.string().email(),
    domain: z.string().regex(/^[a-z0-9.-]+\.[a-z]{2,}$/i),
  })
  .strict();

const CONSENT_TTL_MS = 15 * 60_000;

@Controller()
export class IntegrationsController {
  private readonly consentSealer: Sealer;

  constructor(
    private readonly prisma: PrismaService,
    private readonly runtime: RuntimeService,
    private readonly audit: AuditService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {
    this.consentSealer = new Sealer(`${config.SESSION_SECRET}:m365-consent`);
  }

  /** Overview for the integrations page. Secrets are never returned. */
  @Get("orgs/:orgId/integrations")
  @UseGuards(SessionGuard, OrgAccessGuard)
  @RequirePermission("integrations.read")
  async get(@Param("orgId") orgId: string) {
    const { source, clouds } = await this.prisma.tenant(orgId, async (tx) => ({
      source: await tx.sourceConnection.findFirst(),
      clouds: await tx.cloudConnection.findMany(),
    }));
    return {
      source: source && {
        kind: source.kind,
        clientId: source.clientId,
        writeEnabled: source.writeEnabled,
        health: source.health,
        lastCheckedAt: source.lastCheckedAt,
        lastError: source.lastError,
        grantedScopes: source.grantedScopes,
        accountName: source.accountName,
      },
      clouds: clouds.map((c) => ({ kind: c.kind, tenantRef: c.tenantRef, config: c.config, features: c.features, health: c.health, lastCheckedAt: c.lastCheckedAt, lastError: c.lastError })),
      platform: {
        m365Available: Boolean(this.runtime.platform.m365App),
        m365Permissions: M365_PERMISSIONS,
        googleAvailable: Boolean(this.runtime.platform.googleServiceAccount),
        googleServiceAccountClientId: this.runtime.platform.googleServiceAccount?.client_id ?? null,
        googleScopes: [...GOOGLE_SCOPES, GOOGLE_CALENDAR_SCOPE],
      },
    };
  }

  @Put("orgs/:orgId/integrations/source")
  @UseGuards(SessionGuard, OrgAccessGuard)
  @RequirePermission("integrations.manage")
  async putSource(@Param("orgId") orgId: string, @Body() body: unknown, @Req() req: Request) {
    const b = parse(SourceBody, body);
    return this.prisma.tenant(orgId, async (tx) => {
      const dataKeyEnc = await this.runtime.ensureDataKey(tx, orgId);
      const existing = await tx.sourceConnection.findFirst();
      if (!existing && !b.clientSecret) throw new BadRequestException("clientSecret is required");
      if (existing && existing.kind !== b.kind) {
        const people = await tx.sourceRecord.count();
        if (people > 0) throw new BadRequestException("This organisation already has people imported from the other product. Changing the source isn't supported.");
      }
      const data = {
        kind: b.kind,
        clientId: b.clientId,
        writeEnabled: b.writeEnabled,
        ...(b.clientSecret ? { secretEnc: this.runtime.platform.keyRing.encrypt(orgId, dataKeyEnc, b.clientSecret), health: "unknown" as const } : {}),
      };
      const row = existing
        ? await tx.sourceConnection.update({ where: { id: existing.id }, data })
        : await tx.sourceConnection.create({ data: { organisationId: orgId, ...data, secretEnc: data.secretEnc! } });
      await this.audit.record(orgId, { actor: req.principal!, action: "integration.source.save", result: "success", targetType: "source_connection", targetId: row.id, detail: { kind: b.kind, clientId: b.clientId, writeEnabled: b.writeEnabled, secretChanged: Boolean(b.clientSecret) }, ip: req.ip }, tx);
      return { ok: true };
    });
  }

  @Post("orgs/:orgId/integrations/source/test")
  @UseGuards(SessionGuard, OrgAccessGuard)
  @RequirePermission("integrations.manage")
  async testSource(@Param("orgId") orgId: string) {
    const clients = await this.prisma.tenant(orgId, (tx) => this.runtime.clients(tx, orgId));
    if (!clients.source) throw new IntegrationError("Save the CharitySuite or ChurchSuite credentials first.", "not_configured");
    return this.recordHealth(orgId, "source", null, () => (clients.source as ChurchSuiteClient).testConnection(), (r) => ({ accountName: r.accountName, grantedScopes: r.scopes }));
  }

  /** Step 1 of Microsoft 365: send an administrator to grant admin consent to the platform app. */
  @Get("orgs/:orgId/integrations/m365/consent-url")
  @UseGuards(SessionGuard, OrgAccessGuard)
  @RequirePermission("integrations.manage")
  consentUrl(@Param("orgId") orgId: string, @Req() req: Request) {
    const app = this.runtime.platform.m365App;
    if (!app) throw new IntegrationError("Microsoft 365 isn't enabled on this platform.", "not_configured");
    const state = this.consentSealer.seal({ orgId, userId: req.principal!.userId, exp: Date.now() + CONSENT_TTL_MS });
    return { url: m365AdminConsentUrl(app, this.consentRedirect(), state) };
  }

  /**
   * Step 2: Microsoft redirects back here with the tenant id. The state is
   * sealed and bound to the user who started, so it can't be replayed.
   */
  @Get("integrations/m365/callback")
  @UseGuards(SessionGuard)
  async consentCallback(@Query() q: Record<string, string>, @Req() req: Request, @Res() res: Response) {
    const web = this.config.WEB_ORIGIN.split(",")[0]!;
    const state = this.consentSealer.unseal<{ orgId: string; userId: string; exp: number }>(q.state ?? "");
    if (!state || state.exp < Date.now() || state.userId !== req.principal!.userId || !UUID.test(state.orgId)) {
      return res.redirect(303, `${web}/?error=consent_state`);
    }
    const back = `${web}/orgs/${state.orgId}/integrations`;
    if (q.error || q.admin_consent?.toLowerCase() !== "true" || !q.tenant || !UUID.test(q.tenant)) {
      return res.redirect(303, `${back}?m365=declined`);
    }
    // Re-check permission now: the user's roles may have changed in between.
    const allowed = await this.prisma.tenant(state.orgId, async (tx) => {
      const roles = await tx.roleAssignment.findMany({ where: { portalUserId: state.userId } });
      return roles.some((r) => r.role === "organisation_admin");
    });
    if (!allowed) return res.redirect(303, `${back}?m365=forbidden`);
    await this.prisma.tenant(state.orgId, async (tx) => {
      const existing = await tx.cloudConnection.findFirst({ where: { kind: "m365" } });
      if (existing && existing.tenantRef !== q.tenant) throw new IntegrationError("This organisation is already connected to a different Microsoft tenant.", "conflict");
      if (!existing) await tx.cloudConnection.create({ data: { organisationId: state.orgId, kind: "m365", tenantRef: q.tenant!, config: { defaultUsageLocation: "GB" } } });
      await this.audit.record(state.orgId, { actor: req.principal!, action: "integration.m365.consented", result: "success", targetType: "cloud_connection", detail: { tenant: q.tenant }, ip: req.ip }, tx);
    });
    await this.testCloud(state.orgId, "m365").catch(() => undefined);
    return res.redirect(303, `${back}?m365=connected`);
  }

  @Put("orgs/:orgId/integrations/google")
  @UseGuards(SessionGuard, OrgAccessGuard)
  @RequirePermission("integrations.manage")
  async putGoogle(@Param("orgId") orgId: string, @Body() body: unknown, @Req() req: Request) {
    const b = parse(GoogleBody, body);
    if (!this.runtime.platform.googleServiceAccount) throw new IntegrationError("Google Workspace isn't enabled on this platform.", "not_configured");
    if (b.adminEmail.split("@")[1]!.toLowerCase() !== b.domain.toLowerCase()) throw new BadRequestException("The admin email must be in the primary domain.");
    await this.prisma.tenant(orgId, async (tx) => {
      const existing = await tx.cloudConnection.findFirst({ where: { kind: "google" } });
      const config = { ...((existing?.config as object) ?? {}), adminEmail: b.adminEmail, domain: b.domain.toLowerCase() } as Prisma.InputJsonValue;
      if (existing) await tx.cloudConnection.update({ where: { id: existing.id }, data: { tenantRef: b.customerId, config, health: "unknown" } });
      else await tx.cloudConnection.create({ data: { organisationId: orgId, kind: "google", tenantRef: b.customerId, config } });
      await this.audit.record(orgId, { actor: req.principal!, action: "integration.google.save", result: "success", targetType: "cloud_connection", detail: { customerId: b.customerId, adminEmail: b.adminEmail, domain: b.domain }, ip: req.ip }, tx);
    });
    return { ok: true };
  }

  @Post("orgs/:orgId/integrations/:kind/test")
  @UseGuards(SessionGuard, OrgAccessGuard)
  @RequirePermission("integrations.manage")
  test(@Param("orgId") orgId: string, @Param("kind") kind: string) {
    if (kind !== "m365" && kind !== "google") throw new BadRequestException("Unknown integration");
    return this.testCloud(orgId, kind);
  }

  @Patch("orgs/:orgId/integrations/:kind")
  @UseGuards(SessionGuard, OrgAccessGuard)
  @RequirePermission("integrations.manage")
  async patchCloud(@Param("orgId") orgId: string, @Param("kind") kind: string, @Body() body: unknown, @Req() req: Request) {
    if (kind !== "m365" && kind !== "google") throw new BadRequestException("Unknown integration");
    const b = parse(CloudPatch, body);
    return this.prisma.tenant(orgId, async (tx) => {
      const c = await tx.cloudConnection.findFirst({ where: { kind } });
      if (!c) throw new IntegrationError("That integration isn't connected.", "not_found");
      const config = { ...(c.config as Record<string, unknown>) };
      if (b.defaultUsageLocation) config.defaultUsageLocation = b.defaultUsageLocation;
      if (b.sharepointAdminUrl !== undefined) config.sharepointAdminUrl = b.sharepointAdminUrl;
      const row = await tx.cloudConnection.update({ where: { id: c.id }, data: { config: config as Prisma.InputJsonValue, ...(b.features ? { features: b.features } : {}) } });
      await this.audit.record(orgId, { actor: req.principal!, action: `integration.${kind}.update`, result: "success", targetType: "cloud_connection", targetId: c.id, detail: b, ip: req.ip }, tx);
      return { features: row.features, config: row.config };
    });
  }

  /** Disconnect: removes the stored connection only. Nothing in the cloud directory changes. */
  @Delete("orgs/:orgId/integrations/:kind")
  @UseGuards(SessionGuard, OrgAccessGuard)
  @RequirePermission("integrations.manage")
  async disconnect(@Param("orgId") orgId: string, @Param("kind") kind: string, @Req() req: Request) {
    return this.prisma.tenant(orgId, async (tx) => {
      const n = kind === "source" ? await tx.sourceConnection.deleteMany() : kind === "m365" || kind === "google" ? await tx.cloudConnection.deleteMany({ where: { kind } }) : null;
      if (!n) throw new BadRequestException("Unknown integration");
      await this.audit.record(orgId, { actor: req.principal!, action: `integration.${kind}.disconnect`, result: "success", ip: req.ip }, tx);
      return { removed: n.count };
    });
  }

  /** Licences available in the tenant, for the rule builder (read live). */
  @Get("orgs/:orgId/integrations/:kind/licences")
  @UseGuards(SessionGuard, OrgAccessGuard)
  @RequirePermission("rules.read")
  async licences(@Param("orgId") orgId: string, @Param("kind") kind: string) {
    const clients = await this.prisma.tenant(orgId, (tx) => this.runtime.clients(tx, orgId));
    if (kind === "m365" && clients.m365) return clients.m365.skus();
    if (kind === "google" && clients.google) {
      const assigned = await clients.google.licenceAssignments();
      return clients.google.licenceSkus([...new Set([...assigned.values()].flat())]);
    }
    throw new IntegrationError("That integration isn't connected.", "not_connected");
  }

  private async testCloud(orgId: string, kind: "m365" | "google") {
    const clients = await this.prisma.tenant(orgId, (tx) => this.runtime.clients(tx, orgId));
    const client = kind === "m365" ? clients.m365 : clients.google;
    if (!client) throw new IntegrationError(kind === "m365" ? "Microsoft 365 isn't connected yet." : "Google Workspace isn't set up yet.", "not_configured");
    return this.recordHealth(orgId, "cloud", kind, async () => {
      if (client instanceof M365Client) return client.testConnection();
      return (client as GoogleClient).testConnection();
    }, (r) => r);
  }

  private async recordHealth<T>(orgId: string, target: "source" | "cloud", kind: "m365" | "google" | null, test: () => Promise<T>, extra: (r: T) => Record<string, unknown>) {
    try {
      const r = await test();
      await this.prisma.tenant(orgId, async (tx) => {
        const data = { health: "ok" as const, lastCheckedAt: new Date(), lastError: null };
        if (target === "source") {
          const e = extra(r) as { accountName: string | null; grantedScopes: string[] };
          await tx.sourceConnection.updateMany({ data: { ...data, accountName: e.accountName, grantedScopes: e.grantedScopes } });
        } else {
          const c = await tx.cloudConnection.findFirstOrThrow({ where: { kind: kind! } });
          const initialDomain = (r as { initialDomain?: string | null }).initialDomain;
          const config = initialDomain ? { ...(c.config as object), initialDomain } : (c.config as object);
          await tx.cloudConnection.update({ where: { id: c.id }, data: { ...data, config: config as Prisma.InputJsonValue } });
        }
      });
      return { ok: true, ...extra(r) };
    } catch (err) {
      const message = err instanceof IntegrationError ? err.message : "The connection test failed unexpectedly.";
      await this.prisma.tenant(orgId, (tx) =>
        target === "source"
          ? tx.sourceConnection.updateMany({ data: { health: "error", lastCheckedAt: new Date(), lastError: message } })
          : tx.cloudConnection.updateMany({ where: { kind: kind! }, data: { health: "error", lastCheckedAt: new Date(), lastError: message } }),
      );
      return { ok: false, error: message };
    }
  }

  private consentRedirect() {
    return `${this.config.PUBLIC_API_URL.replace(/\/$/, "")}/api/integrations/m365/callback`;
  }
}
