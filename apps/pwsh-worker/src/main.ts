import { join } from "node:path";
import { Worker } from "bullmq";
import { PWSH_QUEUE, type PwshJob } from "@stewardsync/integrations";
import { runPwshJob, type PwshAuth } from "./run";

const redisUrl = process.env.REDIS_URL ?? "redis://localhost:6379";
const auth: PwshAuth = {
  appId: required("M365_APP_CLIENT_ID"),
  certificatePath: required("M365_APP_CERT_FILE"),
  certificatePasswordFile: process.env.M365_APP_CERT_PASSWORD_FILE ?? null,
};
const scriptPath = join(__dirname, "..", "scripts", "run.ps1");

function required(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is required`);
  return v;
}
function log(level: string, msg: string, fields: Record<string, unknown> = {}) {
  process.stdout.write(JSON.stringify({ t: new Date().toISOString(), level, msg, ...fields }) + "\n");
}

const worker = new Worker<PwshJob>(
  PWSH_QUEUE,
  async (job) => {
    const started = Date.now();
    try {
      const r = await runPwshJob(job.data, auth, { scriptPath });
      log("info", "pwsh.done", { type: job.data.type, tenant: job.data.tenantId, ms: Date.now() - started });
      return r;
    } catch (e) {
      log("error", "pwsh.failed", { type: job.data.type, tenant: job.data.tenantId, error: (e as Error).message });
      throw e;
    }
  },
  // Exchange sessions are slow to open and throttled per tenant: keep this low.
  { connection: { url: redisUrl, maxRetriesPerRequest: null } as never, concurrency: Number(process.env.PWSH_CONCURRENCY ?? 2) },
);
log("info", "pwsh.ready", {});
const stop = async () => {
  await worker.close();
  process.exit(0);
};
process.on("SIGTERM", () => void stop());
process.on("SIGINT", () => void stop());
