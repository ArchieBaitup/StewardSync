import { createPrismaClient, withTenant } from "@stewardsync/db";
import {
  housekeeping,
  loadPlatformConfig,
  Queues,
  Redis,
  redisConnection,
  resumeRun,
  runAction,
  runRetry,
  runSync,
  schedulerTick,
  startRunWorker,
  type RunJob,
  type SyncDeps,
} from "@stewardsync/runtime";
import { log } from "./log";

const DATABASE_URL = process.env.DATABASE_URL;
if (!DATABASE_URL) throw new Error("DATABASE_URL is required");
const platform = loadPlatformConfig();
const prisma = createPrismaClient(DATABASE_URL);
const connection = redisConnection(platform.redisUrl);
const redis = new Redis(platform.redisUrl, { maxRetriesPerRequest: null });
const queues = new Queues(connection);
const deps: SyncDeps = { prisma, platform, runPwsh: (job) => queues.runPwsh(job) };
const SCHEDULER = process.env.WORKER_SCHEDULER !== "off";

async function handle(job: RunJob) {
  const started = Date.now();
  log("info", "run.start", { type: job.type, org: job.organisationId, run: job.runId });
  const r =
    job.type === "sync"
      ? await runSync(deps, job.organisationId, job.runId)
      : job.type === "action"
        ? await runAction(deps, job.organisationId, job.runId)
        : job.type === "retry"
          ? await runRetry(deps, job.organisationId, job.runId)
          : await resumeRun(deps, job.organisationId, job.runId);
  log("info", "run.end", { type: job.type, org: job.organisationId, run: job.runId, status: r.status, ms: Date.now() - started });
  return { status: r.status };
}

/**
 * After a crash or deploy: re-queue runs that never started, and fail runs
 * that were mid-flight (their items keep their own status, so a retry is safe).
 */
async function recover() {
  const orgs = await prisma.$queryRaw<{ organisation_id: string }[]>`SELECT organisation_id FROM active_organisation_schedules()`;
  for (const { organisation_id: org } of orgs) {
    const { queued, stuck } = await withTenant(prisma, org, async (tx) => ({
      queued: await tx.syncRun.findMany({ where: { status: "queued", createdAt: { lt: new Date(Date.now() - 2 * 60_000) } }, select: { id: true, kind: true, trigger: true } }),
      stuck: await tx.syncRun.updateMany({
        where: { status: "running", startedAt: { lt: new Date(Date.now() - 2 * 3600_000) } },
        data: { status: "failed", error: "The worker stopped while this run was in progress. Failed changes can be retried.", finishedAt: new Date() },
      }),
    }));
    for (const r of queued) {
      const type: RunJob["type"] = r.trigger === "retry" ? "retry" : r.kind === "action" ? "action" : "sync";
      await queues.enqueueRun({ organisationId: org, runId: r.id, type });
    }
    if (queued.length || stuck.count) log("warn", "recover", { org, requeued: queued.length, failed: stuck.count });
  }
}

async function main() {
  await recover();
  const concurrency = Number(process.env.WORKER_CONCURRENCY ?? 4);
  const worker = startRunWorker(connection, redis, handle, concurrency);
  worker.on("failed", (job, err) => log("error", "run.crashed", { run: job?.data.runId, org: job?.data.organisationId, error: err.message }));
  log("info", "worker.ready", { concurrency, scheduler: SCHEDULER });

  const timers: NodeJS.Timeout[] = [];
  if (SCHEDULER) {
    const tick = () =>
      schedulerTick({ prisma, redis, queues })
        .then((ids) => ids.length && log("info", "scheduler.queued", { runs: ids.length }))
        .catch((e: Error) => log("error", "scheduler.error", { error: e.message }));
    timers.push(setInterval(tick, 60_000));
    void tick();
    timers.push(setInterval(() => housekeeping({ prisma }).catch((e: Error) => log("error", "housekeeping.error", { error: e.message })), 3600_000));
  }

  const shutdown = async (sig: string) => {
    log("info", "worker.stopping", { signal: sig });
    timers.forEach(clearInterval);
    await worker.close();
    await queues.close();
    redis.disconnect();
    await prisma.$disconnect();
    process.exit(0);
  };
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
}

main().catch((e: Error) => {
  log("error", "worker.fatal", { error: e.message });
  process.exit(1);
});
