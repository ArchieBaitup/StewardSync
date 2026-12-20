import "reflect-metadata";
import type { INestApplication } from "@nestjs/common";
import { createPrismaClient, type PrismaClient } from "@stewardsync/db";
import { createApp } from "../src/bootstrap";
import { loadConfig } from "../src/config";
import { newSessionToken } from "../src/auth/session";

/**
 * Integration tests run against a real Postgres with the migrations applied.
 * OWNER_URL connects as the schema owner (bypasses RLS) and is used only to
 * arrange fixtures. APP_URL is the non-owner role the API uses in production.
 */
export const OWNER_URL =
  process.env.TEST_OWNER_DATABASE_URL ?? "postgresql://stewardsync_owner:owner@localhost:5432/stewardsync";
export const APP_URL = process.env.TEST_DATABASE_URL ?? "postgresql://stewardsync_app:app@localhost:5432/stewardsync";

export function ownerDb(): PrismaClient {
  return createPrismaClient(OWNER_URL);
}

export async function resetDb(db: PrismaClient): Promise<void> {
  await db.$executeRawUnsafe(
    `TRUNCATE audit_event, portal_invite, role_assignment, portal_session, portal_user, organisation RESTART IDENTITY CASCADE`,
  );
}

export const WEB_ORIGIN = "http://portal.test";
export const TEST_MASTER_KEY = Buffer.alloc(32, 7).toString("base64");

export async function startApp(extraEnv: Record<string, string> = {}): Promise<INestApplication> {
  const config = loadConfig({
    ...process.env,
    NODE_ENV: "test",
    WEB_ORIGIN,
    PUBLIC_API_URL: "http://api.test",
    SESSION_SECRET: "test-session-secret-that-is-long-enough-123",
    MASTER_KEY: TEST_MASTER_KEY,
    ...extraEnv,
    DATABASE_URL: APP_URL,
    REDIS_URL: process.env.TEST_REDIS_URL ?? "redis://localhost:6379",
  });
  const app = await createApp(config);
  await app.init();
  return app;
}

export async function makeOrg(db: PrismaClient, slug: string) {
  return db.organisation.create({ data: { name: `Org ${slug}`, slug } });
}

export async function makeUser(
  db: PrismaClient,
  name: string,
  opts: { authAgeSeconds?: number; expired?: boolean; disabled?: boolean } = {},
) {
  const user = await db.portalUser.create({
    data: { idp: "entra", subject: `sub-${name}`, email: `${name}@example.test`, displayName: name, disabled: opts.disabled ?? false },
  });
  const { token, hash } = newSessionToken();
  const now = Date.now();
  await db.portalSession.create({
    data: {
      tokenHash: hash,
      portalUserId: user.id,
      authTime: new Date(now - (opts.authAgeSeconds ?? 0) * 1000),
      expiresAt: new Date(opts.expired ? now - 1000 : now + 3600_000),
    },
  });
  return { user, cookie: `ss_session=${token}` };
}
