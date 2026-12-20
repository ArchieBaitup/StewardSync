import { CronExpressionParser } from "cron-parser";
import type { PrismaClient } from "@stewardsync/db";
import type { Redis } from "ioredis";
import { createRun } from "./sync";
import { purgeExpiredCredentials } from "./actions";
import type { Queues } from "./queue";

export const SCHEDULE_TZ = "Europe/London";

/**
 * The most recent fire time of `cron` in (from, to], or null. Times are
 * evaluated in Europe/London so "06:00" stays 06:00 across BST changes.
 */
export function lastFireBetween(cron: string, from: Date, to: Date): Date | null {
  try {
    const it = CronExpressionParser.parse(cron, { currentDate: to, tz: SCHEDULE_TZ });
    const prev = it.prev().toDate();
    // prev() is strictly before `to`; include an exact hit on `to`.
    const exact = CronExpressionParser.parse(cron, { currentDate: new Date(to.getTime() - 1), tz: SCHEDULE_TZ }).next().toDate();
    const t = exact.getTime() === to.getTime() ? exact : prev;
    return t > from && t <= to ? t : null;
  } catch {
    return null;
  }
}

export function validateCron(cron: string): boolean {
  try {
    const it = CronExpressionParser.parse(cron, { tz: SCHEDULE_TZ });
    // Refuse anything more often than every 30 minutes: it would hammer the source API.
    const a = it.next().toDate().getTime();
    const b = it.next().toDate().getTime();
    return b - a >= 30 * 60_000 && cron.trim().split(/\s+/).length === 5;
  } catch {
    return false;
  }
}

/**
 * One scheduler tick. Safe to run from several worker replicas: each fire
 * time is claimed once in Redis before a run is created.
 */
export async function schedulerTick(deps: { prisma: PrismaClient; redis: Redis; queues: Queues }, now = new Date()) {
  const lastKey = "scheduler:last_tick";
  const last = await deps.redis.get(lastKey);
  // After downtime, catch up at most the last 6 hours (a missed run is run once, not many times).
  const from = new Date(Math.max(last ? Number(last) : now.getTime() - 60_000, now.getTime() - 6 * 3600_000));
  await deps.redis.set(lastKey, String(now.getTime()));

  const rows = await deps.prisma.$queryRaw<{ organisation_id: string; sync_schedule: string[] }[]>`SELECT * FROM active_organisation_schedules()`;
  const created: string[] = [];
  for (const row of rows) {
    let fire: Date | null = null;
    for (const cron of row.sync_schedule) {
      const f = lastFireBetween(cron, from, now);
      if (f && (!fire || f > fire)) fire = f;
    }
    if (!fire) continue;
    const claimed = await deps.redis.set(`scheduler:fired:${row.organisation_id}:${fire.getTime()}`, "1", "EX", 3 * 86400, "NX");
    if (claimed !== "OK") continue;
    const run = await createRun(deps.prisma, row.organisation_id, { trigger: "schedule" });
    await deps.queues.enqueueRun({ organisationId: row.organisation_id, runId: run.id, type: "sync" });
    created.push(run.id);
  }
  return created;
}

/** Daily housekeeping: wipe expired credentials. */
export async function housekeeping(deps: { prisma: PrismaClient }) {
  const rows = await deps.prisma.$queryRaw<{ organisation_id: string }[]>`SELECT organisation_id FROM active_organisation_schedules()`;
  for (const r of rows) await purgeExpiredCredentials(deps.prisma, r.organisation_id);
}
