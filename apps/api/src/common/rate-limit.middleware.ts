import type { NextFunction, Request, Response } from "express";
import { Redis } from "ioredis";

export interface RateLimitOptions {
  redisUrl: string;
  /** Requests per minute per client IP, for all API routes. */
  perMinute: number;
  /** Requests per minute per client IP for sign-in routes. */
  authPerMinute: number;
}

/**
 * Fixed one-minute windows in Redis, keyed by client IP (Caddy sets
 * X-Forwarded-For; Express trusts one proxy hop). If Redis is unavailable the
 * request is allowed: availability of the portal matters more than the limit,
 * and the health check reports Redis as down.
 */
export function rateLimit(opts: RateLimitOptions) {
  const redis = new Redis(opts.redisUrl, { lazyConnect: true, maxRetriesPerRequest: 1, enableOfflineQueue: false });
  redis.on("error", () => undefined);
  return async (req: Request, res: Response, next: NextFunction) => {
    if (req.path === "/api/health/live" || req.path === "/api/health/ready") return next();
    const auth = req.path.startsWith("/api/auth/");
    const limit = auth ? opts.authPerMinute : opts.perMinute;
    const window = Math.floor(Date.now() / 60_000);
    const key = `rl:${auth ? "auth" : "all"}:${req.ip ?? "unknown"}:${window}`;
    try {
      if (redis.status === "wait") await redis.connect();
      const n = await redis.incr(key);
      if (n === 1) await redis.expire(key, 70);
      if (n > limit) {
        res.setHeader("Retry-After", String(60 - (Math.floor(Date.now() / 1000) % 60)));
        res.status(429).json({ statusCode: 429, message: "Too many requests. Please wait a minute and try again." });
        return;
      }
    } catch {
      // fail open (see above)
    }
    next();
  };
}
