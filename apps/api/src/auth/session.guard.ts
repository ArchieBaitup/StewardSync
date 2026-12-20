import { CanActivate, ExecutionContext, Inject, Injectable, UnauthorizedException } from "@nestjs/common";
import type { Request } from "express";
import { APP_CONFIG, type AppConfig } from "../config";
import { PrismaService } from "../prisma/prisma.service";
import { hashSessionToken } from "./session";

/**
 * Resolves the session cookie to a portal user. Sessions are created by the
 * OIDC login flow (next slice); this guard only validates them.
 */
@Injectable()
export class SessionGuard implements CanActivate {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<Request>();
    const token: unknown = req.cookies?.[this.config.SESSION_COOKIE_NAME];
    if (typeof token !== "string" || token.length < 20) throw new UnauthorizedException();

    const session = await this.prisma.client.portalSession.findUnique({
      where: { tokenHash: hashSessionToken(token) },
      include: { portalUser: true },
    });
    if (!session || session.expiresAt <= new Date() || session.portalUser.disabled) {
      throw new UnauthorizedException();
    }
    req.principal = {
      userId: session.portalUser.id,
      email: session.portalUser.email,
      displayName: session.portalUser.displayName,
      isPlatformOwner: session.portalUser.isPlatformOwner,
      sessionId: session.id,
      authTime: session.authTime,
    };
    return true;
  }
}
