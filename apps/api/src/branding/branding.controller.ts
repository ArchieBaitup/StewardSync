import { createHash } from "node:crypto";
import { BadRequestException, Body, Controller, Delete, Get, NotFoundException, Param, Put, Req, Res, UseGuards } from "@nestjs/common";
import { brandPalette, LOGO_MAX_BYTES, normaliseHex, sniffLogo } from "@stewardsync/core/brand";
import type { Request, Response } from "express";
import { z } from "zod";
import { AuditService } from "../audit/audit.service";
import { OrgAccessGuard } from "../auth/org-access.guard";
import { RequirePermission } from "../auth/require-permission.decorator";
import { SessionGuard } from "../auth/session.guard";
import { parse } from "../common/validate";
import { PrismaService } from "../prisma/prisma.service";

const BrandingBody = z
  .object({
    displayName: z.string().trim().min(1).max(80).nullable(),
    accentColor: z.string().max(7).nullable(),
  })
  .partial()
  .strict();

/**
 * An organisation's own look in the portal: a display name, an accent colour
 * (adjusted per theme to stay readable) and a small raster logo.
 */
@Controller("orgs/:orgId/branding")
@UseGuards(SessionGuard, OrgAccessGuard)
export class BrandingController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  @RequirePermission("organisation.read")
  async get(@Param("orgId") orgId: string) {
    const b = await this.prisma.tenant(orgId, (tx) => tx.organisationBranding.findUnique({ where: { organisationId: orgId }, select: { displayName: true, accentColor: true, logoHash: true, updatedAt: true } }));
    return {
      displayName: b?.displayName ?? null,
      accentColor: b?.accentColor ?? null,
      palette: b?.accentColor ? brandPalette(b.accentColor) : null,
      logo: b?.logoHash ? { version: b.logoHash.slice(0, 16) } : null,
    };
  }

  @Put()
  @RequirePermission("organisation.update")
  async put(@Param("orgId") orgId: string, @Body() body: unknown, @Req() req: Request) {
    const b = parse(BrandingBody, body);
    let accentColor: string | null | undefined = undefined;
    if (b.accentColor !== undefined) {
      accentColor = b.accentColor === null ? null : normaliseHex(b.accentColor);
      if (accentColor === null && b.accentColor !== null) throw new BadRequestException("The accent colour must be a hex colour such as #0f5c4d.");
    }
    const data = { ...(b.displayName !== undefined ? { displayName: b.displayName } : {}), ...(accentColor !== undefined ? { accentColor } : {}) };
    await this.prisma.tenant(orgId, async (tx) => {
      await tx.organisationBranding.upsert({ where: { organisationId: orgId }, create: { organisationId: orgId, ...data }, update: data });
      await this.audit.record(orgId, { actor: req.principal!, action: "branding.update", result: "success", targetType: "organisation", targetId: orgId, detail: data, ip: req.ip }, tx);
    });
    return this.get(orgId);
  }

  /** The raw image is the request body (see bootstrap: express.raw for this path). */
  @Put("logo")
  @RequirePermission("organisation.update")
  async putLogo(@Param("orgId") orgId: string, @Req() req: Request) {
    const body = req.body as unknown;
    if (!Buffer.isBuffer(body) || body.length === 0) throw new BadRequestException("Send the image as the request body (PNG, JPEG or WebP).");
    if (body.length > LOGO_MAX_BYTES) throw new BadRequestException("The logo must be 256 KB or smaller.");
    const mime = sniffLogo(body);
    if (!mime) throw new BadRequestException("The logo must be a PNG, JPEG or WebP image. SVG isn't accepted.");
    const hash = createHash("sha256").update(body).digest("hex");
    await this.prisma.tenant(orgId, async (tx) => {
      const data = { logo: new Uint8Array(body), logoMime: mime, logoHash: hash };
      await tx.organisationBranding.upsert({ where: { organisationId: orgId }, create: { organisationId: orgId, ...data }, update: data });
      await this.audit.record(orgId, { actor: req.principal!, action: "branding.logo.update", result: "success", targetType: "organisation", targetId: orgId, detail: { bytes: body.length, type: mime, sha256: hash }, ip: req.ip }, tx);
    });
    return this.get(orgId);
  }

  @Delete("logo")
  @RequirePermission("organisation.update")
  async deleteLogo(@Param("orgId") orgId: string, @Req() req: Request) {
    await this.prisma.tenant(orgId, async (tx) => {
      await tx.organisationBranding.updateMany({ where: { organisationId: orgId }, data: { logo: null, logoMime: null, logoHash: null } });
      await this.audit.record(orgId, { actor: req.principal!, action: "branding.logo.remove", result: "success", targetType: "organisation", targetId: orgId, ip: req.ip }, tx);
    });
    return this.get(orgId);
  }

  @Get("logo")
  @RequirePermission("organisation.read")
  async logo(@Param("orgId") orgId: string, @Req() req: Request, @Res() res: Response) {
    const b = await this.prisma.tenant(orgId, (tx) => tx.organisationBranding.findUnique({ where: { organisationId: orgId }, select: { logo: true, logoMime: true, logoHash: true } }));
    if (!b?.logo || !b.logoMime || !b.logoHash) throw new NotFoundException("No logo");
    const etag = `"${b.logoHash.slice(0, 32)}"`;
    res.setHeader("ETag", etag);
    res.setHeader("Cache-Control", "private, max-age=300");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Security-Policy", "default-src 'none'; sandbox");
    res.setHeader("Content-Disposition", "inline; filename=logo");
    if (req.headers["if-none-match"] === etag) return res.status(304).end();
    res.type(b.logoMime).send(Buffer.from(b.logo));
  }
}
