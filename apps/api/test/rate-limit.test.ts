import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { INestApplication } from "@nestjs/common";
import { Redis } from "ioredis";
import request from "supertest";
import { startApp } from "./helpers";

describe("rate limiting", () => {
  let app: INestApplication;
  const redis = new Redis(process.env.TEST_REDIS_URL ?? "redis://localhost:6379");
  beforeAll(async () => {
    const keys = await redis.keys("rl:*");
    if (keys.length) await redis.del(...keys);
    app = await startApp({ RATE_LIMIT_PER_MINUTE: "3", RATE_LIMIT_AUTH_PER_MINUTE: "2" });
  });
  afterAll(async () => {
    await app.close();
    const keys = await redis.keys("rl:*");
    if (keys.length) await redis.del(...keys);
    redis.disconnect();
  });

  it("returns 429 past the limit, but never for health checks", async () => {
    const http = request(app.getHttpServer());
    for (let i = 0; i < 3; i++) expect((await http.get("/api/me")).status).toBe(401);
    const over = await http.get("/api/me");
    expect(over.status).toBe(429);
    expect(over.headers["retry-after"]).toBeDefined();
    for (let i = 0; i < 5; i++) expect((await http.get("/api/health/live")).status).toBe(200);
  });

  it("has a tighter limit on sign-in routes", async () => {
    const http = request(app.getHttpServer());
    await http.get("/api/auth/providers");
    await http.get("/api/auth/providers");
    expect((await http.get("/api/auth/providers")).status).toBe(429);
  });
});
