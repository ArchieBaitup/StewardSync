import { spawn } from "node:child_process";
import { validatePwshJob, type PwshJob } from "@stewardsync/integrations";

export interface PwshAuth {
  appId: string;
  certificatePath: string;
  certificatePasswordFile: string | null;
}

export interface RunnerOptions {
  pwshPath?: string;
  scriptPath: string;
  timeoutMs?: number;
}

/**
 * Run one job through the fixed dispatcher script. The job goes in on stdin
 * as JSON and the result comes back as one JSON line on stdout, so nothing
 * from the job is ever placed on a command line.
 */
export async function runPwshJob(job: PwshJob, auth: PwshAuth, opts: RunnerOptions): Promise<unknown> {
  validatePwshJob(job);
  return new Promise((resolve, reject) => {
    const child = spawn(opts.pwshPath ?? "pwsh", ["-NoLogo", "-NoProfile", "-NonInteractive", "-File", opts.scriptPath], {
      stdio: ["pipe", "pipe", "pipe"],
      env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "/tmp", PSModulePath: process.env.PSModulePath ?? "" },
    });
    let out = "";
    let err = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error("PowerShell job timed out"));
    }, opts.timeoutMs ?? 5 * 60_000);
    child.stdout.on("data", (d: Buffer) => (out += d.toString()));
    child.stderr.on("data", (d: Buffer) => (err += d.toString()));
    child.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      const line = out.trim().split("\n").filter(Boolean).pop() ?? "";
      let parsed: { ok?: boolean; result?: unknown; error?: string } | null = null;
      try {
        parsed = JSON.parse(line);
      } catch {
        parsed = null;
      }
      if (parsed?.ok) return resolve(parsed.result ?? null);
      // The script reports failures as {ok:false,error}; anything else is unexpected.
      reject(new Error(parsed?.error ?? `PowerShell exited with code ${code}${err ? `: ${err.slice(0, 500)}` : ""}`));
    });
    child.stdin.end(JSON.stringify({ job, auth }));
  });
}
