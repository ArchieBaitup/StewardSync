import { BadRequestException, Body, Controller, Delete, Get, Inject, NotFoundException, Param, Post, Put, Patch, Query, Req, Res, UseGuards } from "@nestjs/common";
import type { Prisma } from "@stewardsync/db";
import * as oidc from "openid-client";
import { ChurchSuiteClient, GOOGLE_CALENDAR_SCOPE, GOOGLE_SCOPES, GoogleClient, IntegrationError, M365_PERMISSIONS, M365Client, m365AdminConsentUrl } from "@stewardsync/integrations";
import type { CookieOptions, Request, Response } from "express";
import type { Principal } from "../auth/principal";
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
import { ConsentLinkBody, issueConsentLink, sha256 } from "./consent-links";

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
  private consentDiscovery: Promise<oidc.Configuration> | null = null;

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

  /**
   * Microsoft 365 connection, step 0 from the portal: a short-lived signed
   * ticket for the signed-in organisation admin. The browser then follows
   * the same flow as a shareable consent link (below).
   */
  @Get("orgs/:orgId/integrations/m365/consent-url")
  @UseGuards(SessionGuard, OrgAccessGuard)
  @RequirePermission("integrations.manage")
  consentUrl(@Param("orgId") orgId: string, @Req() req: Request) {
    this.m365AppOrThrow();
    const ticket = this.consentSealer.seal({ orgId, userId: req.principal!.userId, exp: Date.now() + CONSENT_TTL_MS });
    return { url: `${this.apiBase()}/api/connect/m365/start?ticket=${encodeURIComponent(ticket)}` };
  }

  /** Shareable admin consent links, for a customer's IT admin who has no portal account. */
  @Post("orgs/:orgId/integrations/m365/consent-links")
  @UseGuards(SessionGuard, OrgAccessGuard)
  @RequirePermission("integrations.manage")
  async createConsentLink(@Param("orgId") orgId: string, @Body() body: unknown, @Req() req: Request) {
    this.m365AppOrThrow();
    const b = parse(ConsentLinkBody, body ?? {});
    return this.prisma.tenant(orgId, (tx) => issueConsentLink(tx, this.audit, this.config, orgId, b, req));
  }

  @Get("orgs/:orgId/integrations/m365/consent-links")
  @UseGuards(SessionGuard, OrgAccessGuard)
  @RequirePermission("integrations.read")
  listConsentLinks(@Param("orgId") orgId: string) {
    return this.prisma.tenant(orgId, (tx) =>
      tx.m365ConsentLink.findMany({
        orderBy: { createdAt: "desc" },
        take: 20,
        select: { id: true, note: true, createdAt: true, expiresAt: true, revokedAt: true, usedAt: true, usedBy: true },
      }),
    );
  }

  @Delete("orgs/:orgId/integrations/m365/consent-links/:linkId")
  @UseGuards(SessionGuard, OrgAccessGuard)
  @RequirePermission("integrations.manage")
  async revokeConsentLink(@Param("orgId") orgId: string, @Param("linkId") linkId: string, @Req() req: Request) {
    if (!UUID.test(linkId)) throw new NotFoundException();
    return this.prisma.tenant(orgId, async (tx) => {
      const r = await tx.m365ConsentLink.updateMany({ where: { id: linkId, revokedAt: null, usedAt: null }, data: { revokedAt: new Date() } });
      if (!r.count) throw new NotFoundException("That link isn't active.");
      await this.audit.record(orgId, { actor: req.principal!, action: "integration.m365.consent_link_revoked", result: "success", targetType: "m365_consent_link", targetId: linkId, ip: req.ip }, tx);
      return { ok: true };
    });
  }

  /** Public: what a consent link is for. Anyone holding the link can see this much. */
  @Get("connect/m365/link/:token")
  async describeConsentLink(@Param("token") token: string) {
    const link = await this.findConsentLink(token);
    if (!link) throw new NotFoundException("This link has expired, been used or been withdrawn. Ask for a new one.");
    const app = this.m365AppOrThrow();
    return {
      organisation: link.organisationName,
      expiresAt: link.expiresAt,
      clientId: app.clientId,
      permissions: M365_PERMISSIONS,
      startUrl: `${this.apiBase()}/api/connect/m365/start?link=${encodeURIComponent(token)}`,
    };
  }

  /**
   * Step 1: sign the admin in with Microsoft (openid profile only) so we learn
   * their tenant from a verified ID token. Microsoft documents that the
   * `tenant` on the admin consent redirect must not be trusted.
   */
  @Get("connect/m365/start")
  async consentStart(@Query() q: Record<string, string>, @Res() res: Response) {
    const app = this.m365AppOrThrow();
    let flow: ConsentFlow;
    if (q.link) {
      const link = await this.findConsentLink(q.link);
      if (!link) return res.redirect(303, this.doneUrl("expired"));
      flow = { via: "link", orgId: link.organisationId, linkId: link.id };
    } else {
      const t = this.consentSealer.unseal<{ orgId: string; userId: string; exp: number }>(q.ticket ?? "");
      if (!t || t.exp < Date.now() || !UUID.test(t.orgId)) return res.redirect(303, this.doneUrl("expired"));
      flow = { via: "portal", orgId: t.orgId, userId: t.userId };
    }
    const cfg = await this.consentOidc(app);
    const verifier = oidc.randomPKCECodeVerifier();
    const state = oidc.randomState();
    const nonce = oidc.randomNonce();
    const url = oidc.buildAuthorizationUrl(cfg, {
      redirect_uri: `${this.apiBase()}/api/connect/m365/signin`,
      scope: "openid profile",
      code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
      code_challenge_method: "S256",
      state,
      nonce,
      prompt: "select_account",
    });
    this.setFlowCookie(res, { ...flow, step: "signin", state, nonce, verifier, exp: Date.now() + CONSENT_TTL_MS });
    return res.redirect(302, url.href);
  }

  /** Step 2: verified sign-in. Send the admin to consent in their own tenant. */
  @Get("connect/m365/signin")
  async consentSignedIn(@Req() req: Request, @Res() res: Response) {
    const app = this.m365AppOrThrow();
    const f = this.readFlowCookie(req);
    if (!f || f.step !== "signin") return res.redirect(303, this.doneUrl("expired"));
    let tid: string;
    let who: string;
    try {
      const cfg = await this.consentOidc(app);
      const current = new URL(req.originalUrl, this.apiBase());
      const tokens = await oidc.authorizationCodeGrant(cfg, current, { pkceCodeVerifier: f.verifier, expectedState: f.state, expectedNonce: f.nonce, idTokenExpected: true });
      const claims = (tokens.claims() ?? {}) as Record<string, unknown>;
      tid = typeof claims.tid === "string" ? claims.tid : "";
      who = String(claims.preferred_username ?? claims.email ?? claims.oid ?? "unknown").slice(0, 200);
      if (!UUID.test(tid)) throw new Error("no tenant id");
    } catch {
      return res.redirect(303, this.doneUrl("signin_failed", f));
    }
    const consentState = oidc.randomState();
    this.setFlowCookie(res, { ...f, step: "consent", state: consentState, tid, who, exp: Date.now() + CONSENT_TTL_MS });
    return res.redirect(302, m365AdminConsentUrl(app, `${this.apiBase()}/api/connect/m365/callback`, consentState, tid, this.config.M365_LOGIN_BASE));
  }

  /** Step 3: Microsoft returns after consent. Bind the verified tenant to the organisation. */
  @Get("connect/m365/callback")
  async consentCallback(@Query() q: Record<string, string>, @Req() req: Request, @Res() res: Response) {
    const f = this.readFlowCookie(req);
    res.clearCookie(FLOW_COOKIE, { ...this.cookieBase(), path: "/api/connect/m365" });
    if (!f || f.step !== "consent" || !f.tid || q.state !== f.state) return res.redirect(303, this.doneUrl("expired"));
    if (q.error || q.admin_consent?.toLowerCase() !== "true") return res.redirect(303, this.doneUrl("declined", f));
    // The tenant must be the one the admin proved by signing in.
    if ((q.tenant ?? "").toLowerCase() !== f.tid.toLowerCase()) return res.redirect(303, this.doneUrl("mismatch", f));

    const outcome = await this.prisma
      .tenant(f.orgId, async (tx) => {
        if (f.via === "portal") {
          // Re-check permission now: the user's roles may have changed in between.
          const roles = await tx.roleAssignment.findMany({ where: { portalUserId: f.userId } });
          if (!roles.some((r) => r.role === "organisation_admin")) return "forbidden" as const;
        } else {
          const used = await tx.m365ConsentLink.updateMany({
            where: { id: f.linkId, usedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
            data: { usedAt: new Date(), usedBy: f.who ?? null, tenantRef: f.tid },
          });
          if (!used.count) return "expired" as const;
        }
        const existing = await tx.cloudConnection.findFirst({ where: { kind: "m365" } });
        if (existing && existing.tenantRef.toLowerCase() !== f.tid!.toLowerCase()) return "conflict" as const;
        if (!existing) await tx.cloudConnection.create({ data: { organisationId: f.orgId, kind: "m365", tenantRef: f.tid!, config: { defaultUsageLocation: "GB" } } });
        await this.audit.record(
          f.orgId,
          {
            actor: f.via === "portal" ? ({ userId: f.userId } as Principal) : { system: `consent-link:${f.linkId}` },
            action: "integration.m365.consented",
            result: "success",
            targetType: "cloud_connection",
            detail: { tenant: f.tid, consentedBy: f.who, via: f.via },
            ip: req.ip,
          },
          tx,
        );
        return "connected" as const;
      })
      .catch((e: unknown) => {
        // The unique index stops one tenant being attached to two organisations.
        if (/unique|duplicate|P2002/i.test(String((e as Error)?.message ?? e)) || (e as { code?: string })?.code === "P2002") return "taken" as const;
        throw e;
      });
    if (outcome === "connected") {
      const test = await this.testCloud(f.orgId, "m365").catch(() => ({ ok: false }));
      return res.redirect(303, this.doneUrl(test.ok ? "connected" : "connected_untested", f));
    }
    return res.redirect(303, this.doneUrl(outcome, f));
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

  private async findConsentLink(token: string) {
    const [orgId] = String(token).split(".");
    if (!orgId || !UUID.test(orgId) || token.length > 200) return null;
    return this.prisma.tenant(orgId, async (tx) => {
      const link = await tx.m365ConsentLink.findUnique({ where: { tokenHash: sha256(token) } });
      if (!link || link.organisationId !== orgId || link.usedAt || link.revokedAt || link.expiresAt < new Date()) return null;
      const org = await tx.organisation.findUnique({ where: { id: orgId }, include: { branding: { select: { displayName: true } } } });
      if (!org || org.status !== "active") return null;
      return { ...link, organisationName: org.branding?.displayName || org.name };
    });
  }

  private m365AppOrThrow() {
    const app = this.runtime.platform.m365App;
    if (!app) throw new IntegrationError("Microsoft 365 isn't enabled on this platform.", "not_configured");
    return app;
  }

  private consentOidc(app: { clientId: string; clientSecret: string }): Promise<oidc.Configuration> {
    if (!this.consentDiscovery) {
      const issuer = this.config.M365_CONSENT_ISSUER ?? `${this.config.M365_LOGIN_BASE.replace(/\/$/, "")}/organizations/v2.0`;
      const insecure = this.config.NODE_ENV !== "production" && issuer.startsWith("http:");
      this.consentDiscovery = oidc.discovery(new URL(issuer), app.clientId, app.clientSecret, undefined, insecure ? { execute: [oidc.allowInsecureRequests] } : undefined).catch((e: unknown) => {
        this.consentDiscovery = null;
        throw e;
      });
    }
    return this.consentDiscovery;
  }

  private apiBase() {
    return this.config.PUBLIC_API_URL.replace(/\/$/, "");
  }

  private cookieBase(): CookieOptions {
    return { httpOnly: true, secure: this.config.NODE_ENV === "production", sameSite: "lax" };
  }

  private setFlowCookie(res: Response, f: ConsentFlowState) {
    res.cookie(FLOW_COOKIE, this.consentSealer.seal(f), { ...this.cookieBase(), path: "/api/connect/m365", maxAge: CONSENT_TTL_MS });
  }

  private readFlowCookie(req: Request): ConsentFlowState | null {
    const f = this.consentSealer.unseal<ConsentFlowState>(String(req.cookies?.[FLOW_COOKIE] ?? ""));
    return f && f.exp > Date.now() && UUID.test(f.orgId) ? f : null;
  }

  /** Where the browser lands at the end: the portal for admins, a public page for link holders. */
  private doneUrl(status: string, f?: ConsentFlow) {
    const web = this.config.WEB_ORIGIN.split(",")[0]!.replace(/\/$/, "");
    if (f?.via === "portal") return `${web}/orgs/${f.orgId}/integrations?m365=${status}`;
    return `${web}/connect/microsoft/done?status=${status}`;
  }
}

const FLOW_COOKIE = "ss_m365c";

type ConsentFlow = { via: "link"; orgId: string; linkId: string } | { via: "portal"; orgId: string; userId: string };
type ConsentFlowState = ConsentFlow & { step: "signin" | "consent"; state: string; nonce: string; verifier: string; exp: number; tid?: string; who?: string };


