import { Controller, Get, HttpCode, Inject, NotFoundException, Param, Post, Query, Req, Res } from "@nestjs/common";
import type { CookieOptions, Request, Response } from "express";
import { APP_CONFIG, type AppConfig } from "../config";
import { LoginService } from "./login.service";
import { OidcService } from "./oidc/oidc.service";
import { Sealer } from "./oidc/sealed-cookie";

const LOGIN_COOKIE = "ss_oidc";
const LOGIN_TTL_MS = 10 * 60 * 1000;

interface LoginState {
  p: string;
  state: string;
  nonce: string;
  verifier: string;
  returnTo: string;
  exp: number;
}

/** Only same-site relative paths, never "//host" or schemes. */
export function safeReturnTo(value: unknown): string {
  if (typeof value !== "string" || !value.startsWith("/") || value.startsWith("//") || value.includes("\\")) return "/";
  return value.slice(0, 512);
}

@Controller("auth")
export class AuthController {
  private readonly sealer: Sealer;

  constructor(
    private readonly oidc: OidcService,
    private readonly login: LoginService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {
    this.sealer = new Sealer(config.SESSION_SECRET);
  }

  private cookieBase(): CookieOptions {
    return { httpOnly: true, secure: this.config.NODE_ENV === "production", sameSite: "lax" };
  }

  private webUrl(path: string): string {
    const origin = this.config.WEB_ORIGIN.split(",")[0]!.replace(/\/$/, "");
    return `${origin}${path}`;
  }

  /** Providers the portal can offer on its sign-in page. */
  @Get("providers")
  providers() {
    return this.oidc.list();
  }

  @Get(":provider/login")
  async start(@Param("provider") provider: string, @Query("returnTo") returnTo: unknown, @Res() res: Response) {
    if (!this.oidc.has(provider)) throw new NotFoundException();
    const s = await this.oidc.start(provider);
    const sealed = this.sealer.seal({
      p: provider,
      state: s.state,
      nonce: s.nonce,
      verifier: s.codeVerifier,
      returnTo: safeReturnTo(returnTo),
      exp: Date.now() + LOGIN_TTL_MS,
    } satisfies LoginState);
    res.cookie(LOGIN_COOKIE, sealed, { ...this.cookieBase(), path: "/api/auth", maxAge: LOGIN_TTL_MS });
    res.redirect(302, s.url.href);
  }

  @Get(":provider/callback")
  async callback(@Param("provider") provider: string, @Req() req: Request, @Res() res: Response) {
    if (!this.oidc.has(provider)) throw new NotFoundException();
    const sealed: unknown = req.cookies?.[LOGIN_COOKIE];
    res.clearCookie(LOGIN_COOKIE, { ...this.cookieBase(), path: "/api/auth" });
    const st = typeof sealed === "string" ? this.sealer.unseal<LoginState>(sealed) : null;
    if (!st || st.p !== provider || st.exp < Date.now()) return res.redirect(302, this.webUrl("/sign-in?error=expired"));

    let identity;
    try {
      const current = new URL(req.originalUrl, this.oidc.redirectUri(provider));
      identity = await this.oidc.finish(provider, current, { state: st.state, nonce: st.nonce, codeVerifier: st.verifier });
    } catch {
      return res.redirect(302, this.webUrl("/sign-in?error=failed"));
    }

    const outcome = await this.login.signIn(provider, identity, req.ip);
    if (!outcome.ok) return res.redirect(302, this.webUrl(`/sign-in?error=${outcome.reason}`));

    res.cookie(this.config.SESSION_COOKIE_NAME, outcome.token, { ...this.cookieBase(), path: "/", expires: outcome.expiresAt });
    return res.redirect(302, this.webUrl(st.returnTo));
  }

  @Post("logout")
  @HttpCode(204)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const token: unknown = req.cookies?.[this.config.SESSION_COOKIE_NAME];
    if (typeof token === "string") await this.login.signOut(token);
    res.clearCookie(this.config.SESSION_COOKIE_NAME, { ...this.cookieBase(), path: "/" });
  }
}
