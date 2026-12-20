import { createHash, randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import express from "express";
import { SignJWT, exportJWK, generateKeyPair, type JWK } from "jose";

/**
 * Minimal standards-following OIDC provider for tests: discovery, JWKS,
 * authorize (auto-approves), and token with client auth, PKCE and nonce.
 */
export class MockOidcProvider {
  readonly clientId = "test-client";
  readonly clientSecret = "test-secret-value";
  issuer = "";
  private server?: Server;
  private nextClaims: Record<string, unknown> = {};
  private codes = new Map<string, { claims: Record<string, unknown>; nonce: string; challenge: string; redirectUri: string }>();
  private privateKey!: CryptoKey;
  private jwk!: JWK;

  setNextClaims(claims: Record<string, unknown>): void {
    this.nextClaims = claims;
  }

  async start(): Promise<void> {
    const { privateKey, publicKey } = await generateKeyPair("RS256");
    this.privateKey = privateKey as CryptoKey;
    this.jwk = { ...(await exportJWK(publicKey)), kid: "k1", alg: "RS256", use: "sig" };
    const app = express();
    app.use(express.urlencoded({ extended: false }));

    app.get("/.well-known/openid-configuration", (_req, res) => {
      res.json({
        issuer: this.issuer,
        authorization_endpoint: `${this.issuer}/authorize`,
        token_endpoint: `${this.issuer}/token`,
        jwks_uri: `${this.issuer}/jwks`,
        response_types_supported: ["code"],
        subject_types_supported: ["public"],
        id_token_signing_alg_values_supported: ["RS256"],
        code_challenge_methods_supported: ["S256"],
        token_endpoint_auth_methods_supported: ["client_secret_basic", "client_secret_post"],
      });
    });
    app.get("/jwks", (_req, res) => res.json({ keys: [this.jwk] }));

    app.get("/authorize", (req, res) => {
      const q = req.query as Record<string, string>;
      if (q.client_id !== this.clientId || q.code_challenge_method !== "S256" || !q.nonce || !q.state) {
        res.status(400).send("bad request");
        return;
      }
      const code = randomBytes(16).toString("hex");
      this.codes.set(code, { claims: this.nextClaims, nonce: q.nonce, challenge: q.code_challenge!, redirectUri: q.redirect_uri! });
      const back = new URL(q.redirect_uri!);
      back.searchParams.set("code", code);
      back.searchParams.set("state", q.state);
      res.redirect(302, back.href);
    });

    app.post("/token", async (req, res) => {
      const auth = req.get("authorization");
      const [id, secret] = auth
        ? Buffer.from(auth.replace(/^Basic /, ""), "base64").toString().split(":").map(decodeURIComponent)
        : [req.body.client_id, req.body.client_secret];
      if (id !== this.clientId || secret !== this.clientSecret) return void res.status(401).json({ error: "invalid_client" });
      const entry = this.codes.get(req.body.code);
      this.codes.delete(req.body.code);
      if (!entry || entry.redirectUri !== req.body.redirect_uri) return void res.status(400).json({ error: "invalid_grant" });
      const challenge = createHash("sha256").update(req.body.code_verifier ?? "").digest("base64url");
      if (challenge !== entry.challenge) return void res.status(400).json({ error: "invalid_grant" });
      const idToken = await new SignJWT({ nonce: entry.nonce, auth_time: Math.floor(Date.now() / 1000), ...entry.claims })
        .setProtectedHeader({ alg: "RS256", kid: "k1" })
        .setIssuer(this.issuer)
        .setAudience(this.clientId)
        .setIssuedAt()
        .setExpirationTime("5m")
        .sign(this.privateKey);
      res.json({ access_token: "at", token_type: "Bearer", expires_in: 300, id_token: idToken });
    });

    await new Promise<void>((resolve) => {
      this.server = app.listen(0, "127.0.0.1", () => resolve());
    });
    this.issuer = `http://127.0.0.1:${(this.server!.address() as AddressInfo).port}`;
  }

  async stop(): Promise<void> {
    await new Promise<void>((resolve) => this.server?.close(() => resolve()));
  }
}
