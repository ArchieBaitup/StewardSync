import type { NextFunction, Request, Response } from "express";

const SAFE = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * CSRF defence for cookie-authenticated requests: a state-changing request
 * must come from an allowed origin (Origin header, or Referer as fallback).
 * Works alongside SameSite=Lax session cookies.
 */
export function originCheck(allowed: string[]) {
  const origins = new Set(allowed.map((o) => o.replace(/\/$/, "")));
  return (req: Request, res: Response, next: NextFunction) => {
    if (SAFE.has(req.method)) return next();
    let origin = req.get("origin");
    if (!origin) {
      const ref = req.get("referer");
      if (ref) {
        try {
          origin = new URL(ref).origin;
        } catch {
          origin = undefined;
        }
      }
    }
    if (!origin || !origins.has(origin)) {
      res.status(403).json({ statusCode: 403, message: "Request origin not allowed" });
      return;
    }
    next();
  };
}
