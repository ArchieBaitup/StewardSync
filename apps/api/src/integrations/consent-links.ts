import { createHash, randomBytes } from "node:crypto";
import type { TenantTx } from "@stewardsync/db";
import type { Request } from "express";
import { z } from "zod";
import type { AuditService } from "../audit/audit.service";
import type { AppConfig } from "../config";

export const ConsentLinkBody = z.object({ days: z.number().int().min(1).max(14).default(7), note: z.string().trim().max(200).optional() }).strict();

export function sha256(v: string) {
  return createHash("sha256").update(v).digest("hex");
}

/**
 * Create a shareable Microsoft 365 admin consent link. The token is the
 * organisation id plus 256 random bits; only its hash is stored, so the URL
 * is shown once. Used by organisation admins and by platform owners.
 */
export async function issueConsentLink(tx: TenantTx, audit: AuditService, config: AppConfig, orgId: string, b: z.infer<typeof ConsentLinkBody>, req: Request) {
  const token = `${orgId}.${randomBytes(32).toString("base64url")}`;
  const link = await tx.m365ConsentLink.create({
    data: { organisationId: orgId, tokenHash: sha256(token), note: b.note ?? null, createdBy: req.principal!.userId, expiresAt: new Date(Date.now() + b.days * 86400_000) },
  });
  await audit.record(orgId, { actor: req.principal!, action: "integration.m365.consent_link_created", result: "success", targetType: "m365_consent_link", targetId: link.id, detail: { days: b.days, note: b.note ?? null }, ip: req.ip }, tx);
  const web = config.WEB_ORIGIN.split(",")[0]!.replace(/\/$/, "");
  return { id: link.id, expiresAt: link.expiresAt, url: `${web}/connect/microsoft?t=${encodeURIComponent(token)}` };
}
