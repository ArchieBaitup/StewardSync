import { Inject, Injectable, Logger } from "@nestjs/common";
import * as client from "openid-client";
import { APP_CONFIG, type AppConfig } from "../../config";
import { configuredProviders, identityFromClaims, type ProviderDefinition, type ProviderId, type VerifiedIdentity } from "./providers";

export interface LoginStart {
  url: URL;
  state: string;
  nonce: string;
  codeVerifier: string;
}

@Injectable()
export class OidcService {
  private readonly log = new Logger(OidcService.name);
  private readonly providers: Map<ProviderId, ProviderDefinition>;
  private readonly discovered = new Map<ProviderId, Promise<client.Configuration>>();

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {
    this.providers = configuredProviders(config);
  }

  list(): { id: ProviderId; label: string }[] {
    return [...this.providers.values()].map((p) => ({ id: p.id, label: p.label }));
  }

  has(id: string): id is ProviderId {
    return this.providers.has(id as ProviderId);
  }

  redirectUri(id: ProviderId): string {
    return `${this.config.PUBLIC_API_URL.replace(/\/$/, "")}/api/auth/${id}/callback`;
  }

  private configuration(id: ProviderId): Promise<client.Configuration> {
    let pending = this.discovered.get(id);
    if (!pending) {
      const p = this.providers.get(id)!;
      pending = client
        .discovery(new URL(p.issuer), p.clientId, p.clientSecret, undefined, p.allowInsecure ? { execute: [client.allowInsecureRequests] } : undefined)
        .catch((err: unknown) => {
          this.discovered.delete(id); // retry discovery next time
          throw err;
        });
      this.discovered.set(id, pending);
    }
    return pending;
  }

  async start(id: ProviderId): Promise<LoginStart> {
    const config = await this.configuration(id);
    const codeVerifier = client.randomPKCECodeVerifier();
    const state = client.randomState();
    const nonce = client.randomNonce();
    const url = client.buildAuthorizationUrl(config, {
      redirect_uri: this.redirectUri(id),
      scope: this.providers.get(id)!.scope,
      code_challenge: await client.calculatePKCECodeChallenge(codeVerifier),
      code_challenge_method: "S256",
      state,
      nonce,
      prompt: "select_account",
    });
    return { url, state, nonce, codeVerifier };
  }

  /** Exchange the code and verify the ID token (signature, iss, aud, nonce, state, PKCE). */
  async finish(id: ProviderId, currentUrl: URL, checks: { state: string; nonce: string; codeVerifier: string }): Promise<VerifiedIdentity> {
    const config = await this.configuration(id);
    const tokens = await client.authorizationCodeGrant(config, currentUrl, {
      pkceCodeVerifier: checks.codeVerifier,
      expectedState: checks.state,
      expectedNonce: checks.nonce,
      idTokenExpected: true,
    });
    const claims = tokens.claims();
    if (!claims) throw new Error("No ID token returned");
    return identityFromClaims(id, claims as Record<string, unknown>);
  }
}
