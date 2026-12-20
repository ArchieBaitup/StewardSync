import { DelayedError, Queue, QueueEvents, Worker, type ConnectionOptions, type Job } from "bullmq";
import { validatePwshJob, type PwshJob } from "@stewardsync/integrations";
import { Redis } from "ioredis";

export const QUEUE_RUNS = "runs";
export const QUEUE_PWSH = "pwsh";

/** One job per run. The run row in Postgres is the source of truth; the job only says "go". */
export interface RunJob {
  organisationId: string;
  runId: string;
  type: "sync" | "action" | "retry" | "resume";
}

export function redisConnection(url: string): ConnectionOptions {
  return { url, maxRetriesPerRequest: null } as ConnectionOptions;
}

export class Queues {
  readonly runs: Queue<RunJob>;
  readonly pwsh: Queue<PwshJob>;
  private pwshEvents: QueueEvents | null = null;

  constructor(private readonly connection: ConnectionOptions) {
    const defaults = { removeOnComplete: { age: 7 * 86400, count: 5000 }, removeOnFail: { age: 30 * 86400 } };
    this.runs = new Queue<RunJob>(QUEUE_RUNS, { connection, defaultJobOptions: { ...defaults, attempts: 1 } });
    this.pwsh = new Queue<PwshJob>(QUEUE_PWSH, { connection, defaultJobOptions: { ...defaults, attempts: 3, backoff: { type: "exponential", delay: 15_000 } } });
  }

  /** Queue a run. Actions jump the queue so portal buttons feel immediate. */
  enqueueRun(job: RunJob) {
    // A run can be resumed many times (one per approval decision), so resume
    // jobs get their own ids; the per-organisation lock keeps them in order.
    const jobId = job.type === "resume" ? `resume-${job.runId}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}` : `${job.type}-${job.runId}`;
    return this.runs.add(job.type, job, { jobId, priority: job.type === "sync" ? 10 : 1 });
  }

  /** Run a PowerShell job on the pwsh worker and wait for its result. */
  async runPwsh(job: PwshJob, timeoutMs = 10 * 60_000): Promise<unknown> {
    validatePwshJob(job);
    if (!this.pwshEvents) {
      this.pwshEvents = new QueueEvents(QUEUE_PWSH, { connection: this.connection });
      await this.pwshEvents.waitUntilReady();
    }
    const j = await this.pwsh.add(job.type, job);
    return j.waitUntilFinished(this.pwshEvents, timeoutMs);
  }

  async close() {
    await Promise.all([this.runs.close(), this.pwsh.close(), this.pwshEvents?.close()]);
  }
}

/**
 * A per-organisation lock, so two runs for the same organisation never
 * execute at once (two syncs could plan the same change twice).
 */
export class OrgLock {
  constructor(private readonly redis: Redis, private readonly ttlMs = 30 * 60_000) {}

  async acquire(organisationId: string, owner: string): Promise<boolean> {
    return (await this.redis.set(`lock:org:${organisationId}`, owner, "PX", this.ttlMs, "NX")) === "OK";
  }

  async release(organisationId: string, owner: string): Promise<void> {
    // Only delete the lock if we still hold it.
    await this.redis.eval("if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end", 1, `lock:org:${organisationId}`, owner);
  }
}

/** Start the run worker. `handle` does the work; locking and deferral live here. */
export function startRunWorker(connection: ConnectionOptions, redis: Redis, handle: (job: RunJob) => Promise<unknown>, concurrency = 4) {
  const lock = new OrgLock(redis);
  return new Worker<RunJob>(
    QUEUE_RUNS,
    async (job: Job<RunJob>, token?: string) => {
      const owner = `${job.id}:${token ?? ""}`;
      if (!(await lock.acquire(job.data.organisationId, owner))) {
        // Another run for this organisation is in progress: try again shortly.
        await job.moveToDelayed(Date.now() + 20_000, token);
        throw new DelayedError();
      }
      try {
        return await handle(job.data);
      } finally {
        await lock.release(job.data.organisationId, owner);
      }
    },
    { connection, concurrency },
  );
}

export { Redis };
