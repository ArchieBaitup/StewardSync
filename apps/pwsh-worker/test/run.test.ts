import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runPwshJob } from "../src/run";

const opts = { pwshPath: join(__dirname, "fake-pwsh.sh"), scriptPath: "/unused/run.ps1", timeoutMs: 5000 };
const auth = { appId: "11111111-2222-3333-4444-555555555555", certificatePath: "/certs/app.pfx", certificatePasswordFile: null };
const base = { tenantId: "11111111-2222-3333-4444-555555555555", organization: "kidzklub.onmicrosoft.com" };

describe("PowerShell runner", () => {
  it("returns the result line, ignoring earlier output", async () => {
    await expect(runPwshJob({ ...base, type: "exo.getMailbox", identity: "a@kk.org" }, auth, opts)).resolves.toEqual({ primary: "a@kk.org", addresses: ["SMTP:a@kk.org"] });
  });

  it("surfaces script errors as rejections", async () => {
    await expect(runPwshJob({ ...base, type: "exo.addAlias", identity: "fail@kk.org", address: "x@kk.org" }, auth, opts)).rejects.toThrow(/couldn't be found/);
  });

  it("refuses injection attempts before starting PowerShell", async () => {
    await expect(runPwshJob({ ...base, type: "exo.addAlias", identity: "a@kk.org; Remove-Mailbox x", address: "x@kk.org" }, auth, { ...opts, pwshPath: "/nonexistent" })).rejects.toThrow(/Invalid identity/);
    await expect(runPwshJob({ ...base, organization: "evil.com", type: "exo.getMailbox", identity: "a@kk.org" }, auth, { ...opts, pwshPath: "/nonexistent" })).rejects.toThrow(/organization/);
  });
});
