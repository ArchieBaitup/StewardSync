import { Controller, Get, Req, UseGuards } from "@nestjs/common";
import type { Request } from "express";
import { SessionGuard } from "../auth/session.guard";
import { PrismaService } from "../prisma/prisma.service";

interface MembershipRow {
  organisation_id: string;
  organisation_name: string;
  organisation_slug: string;
  role: string;
}

@Controller("me")
@UseGuards(SessionGuard)
export class MeController {
  constructor(private readonly prisma: PrismaService) {}

  /** The signed-in user and the organisations they can open. */
  @Get()
  async me(@Req() req: Request) {
    const p = req.principal!;
    const rows = await this.prisma.client.$queryRaw<MembershipRow[]>`
      SELECT * FROM memberships_for_user(${p.userId}::uuid)`;
    const orgs = new Map<string, { id: string; name: string; slug: string; roles: string[] }>();
    for (const r of rows) {
      const o = orgs.get(r.organisation_id) ?? { id: r.organisation_id, name: r.organisation_name, slug: r.organisation_slug, roles: [] };
      o.roles.push(r.role);
      orgs.set(r.organisation_id, o);
    }
    // Platform staff also see organisations that have granted them time-limited support access.
    const support = p.isPlatformOwner
      ? await this.prisma.client.$queryRaw<{ organisation_id: string; organisation_name: string; organisation_slug: string; expires_at: Date }[]>`
          SELECT * FROM support_grants_for_user(${p.userId}::uuid)`
      : [];
    return {
      id: p.userId,
      email: p.email,
      displayName: p.displayName,
      isPlatformOwner: p.isPlatformOwner,
      organisations: [...orgs.values()],
      supportAccess: support.map((s) => ({ id: s.organisation_id, name: s.organisation_name, slug: s.organisation_slug, expiresAt: s.expires_at })),
    };
  }
}
