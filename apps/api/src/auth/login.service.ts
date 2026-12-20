import { Inject, Injectable } from "@nestjs/common";
import { APP_CONFIG, type AppConfig } from "../config";
import { AuditService } from "../audit/audit.service";
import { PrismaService } from "../prisma/prisma.service";
import type { ProviderId, VerifiedIdentity } from "./oidc/providers";
import { hashSessionToken, newSessionToken } from "./session";

export type LoginOutcome =
  | { ok: true; token: string; expiresAt: Date; userId: string }
  | { ok: false; reason: "not_invited" | "disabled" };

@Injectable()
export class LoginService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /**
   * Invite-only sign-in. A known (idp, subject) signs in directly. An unknown
   * one is admitted only if a valid invite matches its verified email; the
   * invite is claimed in the same transaction that creates the user.
   */
  async signIn(idp: ProviderId, identity: VerifiedIdentity, ip?: string): Promise<LoginOutcome> {
    const db = this.prisma.client;
    let user = await db.portalUser.findUnique({ where: { idp_subject: { idp, subject: identity.subject } } });
    const joined: { organisation_id: string; role: string }[] = [];

    if (!user) {
      if (!identity.email) return { ok: false, reason: "not_invited" };
      const created = await db.$transaction(async (tx) => {
        const u = await tx.portalUser.create({
          data: { idp, subject: identity.subject, email: identity.email!, displayName: identity.displayName },
        });
        const rows = await tx.$queryRaw<{ organisation_id: string; role: string }[]>`
          SELECT * FROM claim_invites(${idp}, ${identity.email}, ${u.id}::uuid)`;
        if (rows.length === 0) throw new NotInvited();
        return { u, rows };
      }).catch((err: unknown) => {
        if (err instanceof NotInvited) return null;
        throw err;
      });
      if (!created) return { ok: false, reason: "not_invited" };
      user = created.u;
      joined.push(...created.rows);
    } else {
      if (user.disabled) return { ok: false, reason: "disabled" };
      // Keep display details fresh; identity keys never change.
      if (user.displayName !== identity.displayName || (identity.email && user.email !== identity.email)) {
        user = await db.portalUser.update({
          where: { id: user.id },
          data: { displayName: identity.displayName, ...(identity.email ? { email: identity.email } : {}) },
        });
      }
    }

    const { token, hash } = newSessionToken();
    const expiresAt = new Date(Date.now() + this.config.SESSION_TTL_HOURS * 3600_000);
    await db.portalSession.create({
      data: { tokenHash: hash, portalUserId: user.id, authTime: identity.authTime, expiresAt },
    });

    for (const j of joined) {
      await this.audit.record(j.organisation_id, {
        actor: { system: "auth" },
        action: "portal_user.invite_accepted",
        result: "success",
        targetType: "portal_user",
        targetId: user.id,
        detail: { idp, role: j.role },
        ip,
      });
    }
    return { ok: true, token, expiresAt, userId: user.id };
  }

  async signOut(token: string): Promise<void> {
    await this.prisma.client.portalSession.deleteMany({ where: { tokenHash: hashSessionToken(token) } });
  }
}

class NotInvited extends Error {}
