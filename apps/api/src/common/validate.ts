import { BadRequestException, ForbiddenException } from "@nestjs/common";
import { hasPermission, HIGH_RISK, STEP_UP_MAX_AGE_SECONDS, type Permission } from "@stewardsync/core";
import type { Request } from "express";
import type { z } from "zod";

export function parse<T extends z.ZodType>(schema: T, value: unknown): z.infer<T> {
  const r = schema.safeParse(value);
  if (!r.success) throw new BadRequestException(r.error.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`));
  return r.data;
}

/**
 * Check a second permission inside a handler, for routes whose permission
 * depends on the request body (for example, which action to run).
 */
export function requirePermission(req: Request, permission: Permission) {
  const ctx = req.orgContext;
  if (!ctx || !hasPermission(ctx.roles, permission)) throw new ForbiddenException(`You need the "${permission}" permission for this.`);
  if (HIGH_RISK.has(permission) && (Date.now() - req.principal!.authTime.getTime()) / 1000 > STEP_UP_MAX_AGE_SECONDS) {
    throw new ForbiddenException({ message: "Please sign in again to confirm this action.", code: "step_up_required" });
  }
}

export function actorId(req: Request): string {
  return req.principal!.userId;
}

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
