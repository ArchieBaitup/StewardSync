import type { Prisma, PrismaClient, TenantTx } from "@stewardsync/db";
import { withTenant } from "@stewardsync/db";
import { planChanges, type PlanResult } from "@stewardsync/engine";
import { IntegrationError, type CloudProvider, type FetchLike } from "@stewardsync/integrations";
import { buildClients } from "./clients";
import type { PlatformConfig } from "./env";
import { executeRun, type ExecutorDeps } from "./executor";
import { applyMatching, importCloud, importSource } from "./importers";
import { loadPlanInput } from "./load";

export interface SyncDeps extends ExecutorDeps {
  prisma: PrismaClient;
  platform: PlatformConfig;
  fetch?: FetchLike;
}

export interface RunScope {
  /** Limit planning to these people (per-person sync from the portal). */
  personIds?: string[];
}

export interface SyncOutcome {
  status: "completed" | "partial" | "failed" | "awaiting_approval";
  stats: Record<string, unknown>;
  warnings: string[];
}

const ledgerKey = (e: { provider: string; kind: string; subjectRef: string; targetRef: string }) => [e.provider, e.kind, e.subjectRef, e.targetRef].join(":");

/** Create a queued run. The worker picks it up by id. */
export async function createRun(
  prisma: PrismaClient,
  organisationId: string,
  opts: { trigger: "schedule" | "manual" | "portal" | "retry"; dryRun?: boolean; scope?: RunScope; requestedBy?: string | null; kind?: "sync" | "action" },
) {
  return withTenant(prisma, organisationId, (tx) =>
    tx.syncRun.create({
      data: {
        organisationId,
        kind: opts.kind ?? "sync",
        trigger: opts.trigger,
        dryRun: opts.dryRun ?? false,
        scope: (opts.scope ?? {}) as Prisma.InputJsonValue,
        requestedBy: opts.requestedBy ?? null,
      },
    }),
  );
}

/**
 * One reconciliation run (ARCHITECTURE.md section 6):
 * import source -> import clouds -> match -> plan -> persist -> gate -> execute.
 */
export async function runSync(deps: SyncDeps, organisationId: string, runId: string): Promise<SyncOutcome> {
  const t = <T>(fn: (tx: TenantTx) => Promise<T>, timeoutMs = 120_000) => withTenant(deps.prisma, organisationId, fn, { timeoutMs });
  const run = await t((tx) => tx.syncRun.findUniqueOrThrow({ where: { id: runId } }));
  if (run.status !== "queued") return { status: run.status as SyncOutcome["status"], stats: run.stats as Record<string, unknown>, warnings: [] };
  await t((tx) => tx.syncRun.update({ where: { id: runId }, data: { status: "running", startedAt: new Date() } }));

  const warnings: string[] = [];
  try {
    const org = await t((tx) => tx.organisation.findUniqueOrThrow({ where: { id: organisationId } }));
    if (org.status !== "active") throw new IntegrationError("This organisation is suspended, so syncing is paused.", "suspended");
    if (!org.dataKeyEnc) throw new IntegrationError("This organisation has no encryption key yet. Finish setup first.", "not_configured");
    const clients = await t((tx) => buildClients(tx, organisationId, deps.platform, deps.fetch, deps.sleep));
    if (!clients.source) throw new IntegrationError("No CharitySuite or ChurchSuite connection is set up.", "not_connected");

    // 1. Source import.
    let sourceComplete = true;
    const sourceStats = await (async () => {
      try {
        const snap = await clients.source!.snapshot();
        sourceComplete = snap.complete;
        await health(t, "source", null, null);
        return await t((tx) => importSource(tx, organisationId, snap, deps.platform.keyRing, org.dataKeyEnc!), 300_000);
      } catch (err) {
        await health(t, "source", null, errorText(err));
        throw err;
      }
    })();

    // 2. Cloud imports. A failing cloud is skipped (no changes planned for it), not fatal.
    const providers: CloudProvider[] = [];
    const cloudStats: Record<string, unknown> = {};
    for (const [provider, client] of [
      ["m365", clients.m365],
      ["google", clients.google],
    ] as const) {
      if (!client) continue;
      try {
        const snap = await client.snapshot();
        cloudStats[provider] = await t((tx) => importCloud(tx, organisationId, snap), 300_000);
        await t((tx) => applyMatching(tx, organisationId, provider), 300_000);
        await health(t, "cloud", provider, null);
        providers.push(provider);
      } catch (err) {
        const msg = errorText(err);
        await health(t, "cloud", provider, msg);
        warnings.push(`${provider === "m365" ? "Microsoft 365" : "Google Workspace"} could not be read, so it was skipped this run: ${msg}`);
      }
    }

    // 3. Plan.
    const scope = (run.scope ?? {}) as RunScope;
    const input = await t((tx) => loadPlanInput(tx, organisationId, providers, { sourceComplete, ...(scope.personIds?.length ? { onlyPersonIds: scope.personIds } : {}) }));
    const plan = planChanges(input);
    warnings.push(...plan.warnings);

    // 4. Persist the plan and gates. In "every_change" mode nothing applies
    // until an administrator approves it; older runs still waiting are replaced.
    const settings = await t((tx) => tx.organisationSettings.findUnique({ where: { organisationId } }));
    const everyChange = (settings?.approvalMode ?? "every_change") === "every_change";
    if (!run.dryRun) await t((tx) => supersedeWaitingRuns(tx, organisationId, runId), 120_000);
    const heldCount = await t((tx) => persistPlan(tx, organisationId, runId, plan, run.dryRun, everyChange), 120_000);

    const baseStats = { ...plan.stats, source: sourceStats, clouds: cloudStats, held: heldCount, heldReason: everyChange && heldCount > 0 ? "Approval is required for every change." : plan.heldReason, approvalMode: everyChange ? "every_change" : "automatic", warnings };
    if (run.dryRun) {
      return await finish(t, runId, "completed", { ...baseStats, dryRun: true }, null, warnings);
    }

    // 5. Eligibility clock (offboarding grace) only moves on real runs.
    await t((tx) => updateEligibility(tx, plan));

    // 6. Execute what isn't held.
    const result = await executeRun(deps, organisationId, runId);
    const status: SyncOutcome["status"] = heldCount > 0 ? "awaiting_approval" : result.failed > 0 ? "partial" : "completed";
    return await finish(t, runId, status, { ...baseStats, ...result }, null, warnings);
  } catch (err) {
    const msg = errorText(err);
    await t((tx) =>
      tx.auditEvent.create({
        data: { organisationId, actorType: "system", actorId: `run:${runId}`, action: "sync.failed", result: "failure", targetType: "sync_run", targetId: runId, detail: { error: msg } },
      }),
    );
    return await finish(t, runId, "failed", { warnings }, msg, warnings);
  }
}

async function persistPlan(tx: TenantTx, organisationId: string, runId: string, plan: PlanResult, dryRun: boolean, everyChange: boolean): Promise<number> {
  let held = 0;
  const highRisk: { seq: number; op: string; reason: string; personId: string | null }[] = [];
  const data = plan.changes.map((c, i) => {
    const isHeld = !dryRun && (everyChange || (plan.held && c.destructive) || c.requiresApproval === true);
    if (isHeld) held++;
    if (!dryRun && !everyChange && c.requiresApproval) highRisk.push({ seq: i, op: c.op, reason: c.reason, personId: c.personId });
    return {
      organisationId,
      runId,
      seq: i,
      op: c.op,
      provider: c.provider,
      personId: c.personId,
      target: { ...c.target, ...(c.owner ? { __owner: c.owner } : {}) } as Prisma.InputJsonValue,
      reason: c.reason,
      destructive: c.destructive,
      status: isHeld ? ("held" as const) : ("planned" as const),
      idempotencyKey: c.idempotencyKey,
    };
  });
  for (let i = 0; i < data.length; i += 500) await tx.changeItem.createMany({ data: data.slice(i, i + 500) });

  if (!dryRun && everyChange) {
    // One gate for the whole run; administrators decide item by item or all at once.
    if (data.length) {
      await tx.approval.create({
        data: {
          organisationId,
          runId,
          kind: "every_change",
          summary: {
            reason: "Approval is required for every change.",
            items: data.length,
            destructive: plan.changes.filter((c) => c.destructive).length,
            massChange: plan.held ? plan.heldReason : null,
            sample: plan.changes.slice(0, 20).map((c) => c.reason),
          },
        },
      });
    }
    return held;
  }

  if (!dryRun && plan.held) {
    const destructive = plan.changes.filter((c) => c.destructive);
    await tx.approval.create({
      data: {
        organisationId,
        runId,
        kind: "mass_change",
        summary: { reason: plan.heldReason, items: destructive.length, people: plan.stats.destructivePeople, sample: destructive.slice(0, 20).map((c) => c.reason) },
      },
    });
  }
  if (highRisk.length) {
    await tx.approval.create({ data: { organisationId, runId, kind: "high_risk", summary: { reason: "Rules marked these changes as needing approval.", items: highRisk.length, sample: highRisk.slice(0, 20).map((h) => h.reason) } } });
  }
  return held;
}

async function updateEligibility(tx: TenantTx, plan: PlanResult) {
  if (!plan.eligibility.markLost.length && !plan.eligibility.clearLost.length) return;
  const mark = new Set(plan.eligibility.markLost);
  const clear = new Set(plan.eligibility.clearLost);
  const rows = await tx.managedResource.findMany({ where: { kind: "account" } });
  const now = new Date();
  for (const r of rows) {
    const k = ledgerKey(r);
    if (mark.has(k) && !r.lostEligibilityAt) await tx.managedResource.update({ where: { id: r.id }, data: { lostEligibilityAt: now } });
    if (clear.has(k) && r.lostEligibilityAt) await tx.managedResource.update({ where: { id: r.id }, data: { lostEligibilityAt: null } });
  }
}

async function health(t: <T>(fn: (tx: TenantTx) => Promise<T>) => Promise<T>, kind: "source" | "cloud", provider: CloudProvider | null, error: string | null) {
  const data = { health: error ? ("error" as const) : ("ok" as const), lastCheckedAt: new Date(), lastError: error };
  await t((tx) => (kind === "source" ? tx.sourceConnection.updateMany({ data }) : tx.cloudConnection.updateMany({ where: { kind: provider! }, data })));
}

async function finish(
  t: <T>(fn: (tx: TenantTx) => Promise<T>) => Promise<T>,
  runId: string,
  status: SyncOutcome["status"],
  stats: Record<string, unknown>,
  error: string | null,
  warnings: string[],
): Promise<SyncOutcome> {
  await t((tx) =>
    tx.syncRun.update({
      where: { id: runId },
      data: { status, stats: stats as Prisma.InputJsonValue, error, ...(status === "awaiting_approval" ? {} : { finishedAt: new Date() }) },
    }),
  );
  return { status, stats, warnings };
}

function errorText(err: unknown): string {
  return err instanceof IntegrationError ? err.message : `Unexpected error: ${(err as Error)?.message ?? String(err)}`;
}

/**
 * Record an approval decision. Approving releases the run's held items (they
 * become planned again); the caller then runs `resumeRun`. Rejecting skips them.
 */
export async function decideApproval(prisma: PrismaClient, organisationId: string, approvalId: string, decidedBy: string, approve: boolean) {
  return withTenant(prisma, organisationId, async (tx) => {
    const a = await tx.approval.findUnique({ where: { id: approvalId } });
    if (!a) throw new IntegrationError("Approval not found.", "not_found");
    if (a.status !== "pending") throw new IntegrationError("This approval has already been decided.", "conflict");
    await tx.approval.update({ where: { id: a.id }, data: { status: approve ? "approved" : "rejected", decidedBy, decidedAt: new Date() } });
    if (a.runId) {
      const stillPending = await tx.approval.count({ where: { runId: a.runId, status: "pending" } });
      if (stillPending === 0) {
        const approvals = await tx.approval.findMany({ where: { runId: a.runId } });
        const massOk = approvals.filter((x) => x.kind === "mass_change").every((x) => x.status === "approved");
        const riskOk = approvals.filter((x) => x.kind === "high_risk").every((x) => x.status === "approved");
        const allOk = approvals.filter((x) => x.kind === "every_change").every((x) => x.status === "approved");
        const held = await tx.changeItem.findMany({ where: { runId: a.runId, status: "held" } });
        for (const item of held) {
          // An item is released only if every gate that could have held it was approved.
          const ok = (item.destructive ? massOk : true) && riskOk && allOk;
          await tx.changeItem.update({ where: { id: item.id }, data: ok ? { status: "planned" } : { status: "skipped", error: "Not approved." } });
        }
      }
    }
    await tx.auditEvent.create({
      data: { organisationId, actorType: "portal_user", actorId: decidedBy, action: approve ? "approval.approved" : "approval.rejected", result: "success", targetType: "approval", targetId: a.id, detail: { kind: a.kind, runId: a.runId } },
    });
    return { runId: a.runId, resume: a.runId ? (await tx.approval.count({ where: { runId: a.runId, status: "pending" } })) === 0 : false };
  });
}

/** Execute a run's released items after approval and close it. */
export async function resumeRun(deps: SyncDeps, organisationId: string, runId: string): Promise<SyncOutcome> {
  const t = <T>(fn: (tx: TenantTx) => Promise<T>) => withTenant(deps.prisma, organisationId, fn, { timeoutMs: 30_000 });
  const run = await t((tx) => tx.syncRun.findUniqueOrThrow({ where: { id: runId } }));
  if (run.status !== "awaiting_approval") return { status: run.status as SyncOutcome["status"], stats: run.stats as Record<string, unknown>, warnings: [] };
  const result = await executeRun(deps, organisationId, runId);
  const prev = (run.stats ?? {}) as Record<string, number>;
  const failed = (prev.failed ?? 0) + result.failed;
  const stillHeld = await t((tx) => tx.changeItem.count({ where: { runId, status: "held" } }));
  const skipped = await t((tx) => tx.changeItem.count({ where: { runId, status: "skipped" } }));
  const stats = { ...prev, applied: (prev.applied ?? 0) + result.applied, failed, skipped, held: stillHeld };
  if (stillHeld > 0) return finish(t, runId, "awaiting_approval", stats, null, []);
  return finish(t, runId, failed > 0 ? "partial" : "completed", stats, null, []);
}

export interface ChangeDecision {
  /** Item ids to decide. Omit (or null) to decide every held item in the run. */
  itemIds?: string[] | null;
  approve: boolean;
  decidedBy: string;
}

/**
 * Approve or reject individual held changes in a run (approval mode
 * "every_change", but works for any held item). Approved items become planned
 * and are applied by `resumeRun`; rejected items are skipped. When nothing is
 * left held, the run's open approvals close.
 */
export async function decideChanges(prisma: PrismaClient, organisationId: string, runId: string, d: ChangeDecision) {
  return withTenant(prisma, organisationId, async (tx) => {
    const run = await tx.syncRun.findUnique({ where: { id: runId } });
    if (!run) throw new IntegrationError("Sync run not found.", "not_found");
    if (run.status !== "awaiting_approval") throw new IntegrationError("This run isn't waiting for approval.", "conflict");
    const where = { runId, status: "held" as const, ...(d.itemIds ? { id: { in: d.itemIds } } : {}) };
    const items = await tx.changeItem.findMany({ where, select: { id: true, op: true, reason: true, personId: true } });
    if (d.itemIds && items.length !== new Set(d.itemIds).size) throw new IntegrationError("Some of those changes have already been decided, or aren't part of this run.", "conflict");
    if (!items.length) throw new IntegrationError("There are no changes waiting for a decision.", "conflict");
    const ids = items.map((i) => i.id);
    await tx.changeItem.updateMany({
      where: { id: { in: ids } },
      data: d.approve ? { status: "planned" } : { status: "skipped", error: "Rejected by an administrator." },
    });
    await tx.auditEvent.create({
      data: {
        organisationId,
        actorType: "portal_user",
        actorId: d.decidedBy,
        action: d.approve ? "change.approved" : "change.rejected",
        result: "success",
        targetType: "sync_run",
        targetId: runId,
        detail: { count: ids.length, all: !d.itemIds, sample: items.slice(0, 20).map((i) => ({ id: i.id, op: i.op, reason: i.reason })) },
      },
    });
    const remaining = await tx.changeItem.count({ where: { runId, status: "held" } });
    if (remaining === 0) {
      const anyApproved = (await tx.changeItem.count({ where: { runId, status: { in: ["planned", "applied", "failed"] } } })) > 0;
      await tx.approval.updateMany({
        where: { runId, status: "pending" },
        data: { status: anyApproved ? "approved" : "rejected", decidedBy: d.decidedBy, decidedAt: new Date() },
      });
    }
    return { runId, decided: ids.length, remaining, resume: true };
  });
}

/**
 * A new real sync re-plans everything, so changes still waiting on an older
 * run are dropped rather than applied out of date.
 */
async function supersedeWaitingRuns(tx: TenantTx, organisationId: string, runId: string) {
  const waiting = await tx.syncRun.findMany({ where: { status: "awaiting_approval", kind: "sync", id: { not: runId } }, select: { id: true, stats: true } });
  for (const w of waiting) {
    const skipped = await tx.changeItem.updateMany({
      where: { runId: w.id, status: "held" },
      data: { status: "skipped", error: "Replaced by a newer sync, which planned these changes again." },
    });
    await tx.approval.updateMany({ where: { runId: w.id, status: "pending" }, data: { status: "expired", decidedAt: new Date() } });
    const planned = await tx.changeItem.count({ where: { runId: w.id, status: "planned" } });
    const failed = await tx.changeItem.count({ where: { runId: w.id, status: "failed" } });
    // Approved but not yet applied items are dropped too: the newer run planned them afresh.
    if (planned) await tx.changeItem.updateMany({ where: { runId: w.id, status: "planned" }, data: { status: "skipped", error: "Replaced by a newer sync, which planned these changes again." } });
    await tx.syncRun.update({
      where: { id: w.id },
      data: { status: failed ? "partial" : "completed", finishedAt: new Date(), stats: { ...((w.stats ?? {}) as Record<string, unknown>), held: 0, superseded: skipped.count + planned, supersededBy: runId } as Prisma.InputJsonValue },
    });
    await tx.auditEvent.create({
      data: { organisationId, actorType: "system", actorId: `run:${runId}`, action: "sync.superseded", result: "success", targetType: "sync_run", targetId: w.id, detail: { skipped: skipped.count + planned, by: runId } },
    });
  }
}
