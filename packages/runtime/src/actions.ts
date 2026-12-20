import type { Prisma, PrismaClient, TenantTx } from "@stewardsync/db";
import { withTenant } from "@stewardsync/db";
import { redactDetail } from "@stewardsync/core";
import { IntegrationError } from "@stewardsync/integrations";
import { buildClients, requireClient } from "./clients";
import { executeRun, storeCredential } from "./executor";
import { temporaryPassword } from "./passwords";
import type { SyncDeps } from "./sync";

/** Portal actions that are ordinary changes, executed by the change executor. */
export const CHANGE_ACTIONS = ["disable_user", "enable_user", "add_alias", "remove_alias", "add_group_member", "remove_group_member", "assign_licence", "remove_licence"] as const;
/** Account-security actions (brief section 14). */
export const SECURITY_ACTIONS = ["reset_password", "revoke_sessions", "create_tap", "remove_auth_method", "google_2sv_off", "google_backup_codes", "google_sign_out"] as const;

export type ChangeAction = (typeof CHANGE_ACTIONS)[number];
export type SecurityAction = (typeof SECURITY_ACTIONS)[number];
export type PortalAction = ChangeAction | SecurityAction;

const GOOGLE_ONLY: SecurityAction[] = ["google_2sv_off", "google_backup_codes", "google_sign_out"];
const M365_ONLY: SecurityAction[] = ["create_tap", "remove_auth_method", "revoke_sessions"];

export function isPortalAction(x: string): x is PortalAction {
  return (CHANGE_ACTIONS as readonly string[]).includes(x) || (SECURITY_ACTIONS as readonly string[]).includes(x);
}

export interface ActionRequest {
  action: PortalAction;
  /** cloud_identity.id (our row id, not the provider's id). */
  cloudIdentityId: string;
  params?: Record<string, unknown>;
  requestedBy: string;
  reason?: string;
}

/**
 * Queue one portal action as a run of kind "action" with a single item, so it
 * has the same history, audit and retry behaviour as a sync.
 */
export async function createActionRun(prisma: PrismaClient, organisationId: string, req: ActionRequest) {
  return withTenant(prisma, organisationId, async (tx) => {
    const ident = await tx.cloudIdentity.findUnique({ where: { id: req.cloudIdentityId } });
    if (!ident) throw new IntegrationError("That account isn't in the directory.", "not_found");
    const sec = (SECURITY_ACTIONS as readonly string[]).includes(req.action);
    if (sec && GOOGLE_ONLY.includes(req.action as SecurityAction) && ident.provider !== "google") throw new IntegrationError("That action is only available for Google Workspace accounts.", "bad_request");
    if (sec && M365_ONLY.includes(req.action as SecurityAction) && ident.provider !== "m365") throw new IntegrationError("That action is only available for Microsoft 365 accounts.", "bad_request");
    const params = req.params ?? {};
    validateParams(req.action, params);

    const run = await tx.syncRun.create({
      data: { organisationId, kind: "action", trigger: "portal", requestedBy: req.requestedBy, scope: { action: req.action, cloudIdentityId: ident.id } },
    });
    const target: Record<string, unknown> = {
      identityId: ident.externalId,
      username: ident.username,
      ...params,
      __owner: { type: "manual", id: req.requestedBy },
      ...(req.action === "disable_user" ? { adminHold: true } : {}),
    };
    await tx.changeItem.create({
      data: {
        organisationId,
        runId: run.id,
        seq: 0,
        op: sec ? `action.${req.action}` : req.action,
        provider: ident.provider,
        personId: ident.personId,
        target: target as Prisma.InputJsonValue,
        reason: req.reason?.trim() || `Requested in the portal`,
        destructive: req.action.startsWith("remove") || req.action === "disable_user",
        idempotencyKey: `action:${run.id}`,
      },
    });
    return run;
  });
}

function validateParams(action: PortalAction, p: Record<string, unknown>) {
  const str = (k: string) => {
    if (typeof p[k] !== "string" || !(p[k] as string).trim()) throw new IntegrationError(`${k} is required.`, "bad_request");
  };
  if (action === "add_alias" || action === "remove_alias") {
    str("address");
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(p.address as string)) throw new IntegrationError("That isn't a valid email address.", "bad_request");
  }
  if (action === "add_group_member" || action === "remove_group_member") str("groupId");
  if (action === "assign_licence" || action === "remove_licence") str("skuId");
  if (action === "remove_auth_method") {
    str("methodPath");
    str("methodId");
    if (!/^[a-zA-Z]+Methods$/.test(p.methodPath as string)) throw new IntegrationError("Unknown authentication method type.", "bad_request");
  }
}

/** Run a queued action. Returns a summary safe to show (never a secret). */
export async function runAction(deps: SyncDeps, organisationId: string, runId: string) {
  const t = <T>(fn: (tx: TenantTx) => Promise<T>) => withTenant(deps.prisma, organisationId, fn, { timeoutMs: 30_000 });
  const run = await t((tx) => tx.syncRun.findUniqueOrThrow({ where: { id: runId }, include: { items: true } }));
  if (run.status !== "queued") return { status: run.status };
  await t((tx) => tx.syncRun.update({ where: { id: runId }, data: { status: "running", startedAt: new Date() } }));
  const item = run.items[0];
  if (!item) return finish(t, runId, "failed", "The action has no item.");

  if (!item.op.startsWith("action.")) {
    const r = await executeRun(deps, organisationId, runId);
    const after = await t((tx) => tx.changeItem.findUniqueOrThrow({ where: { id: item.id } }));
    return finish(t, runId, r.failed ? "failed" : "completed", after.error, r);
  }

  const op = item.op.slice("action.".length) as SecurityAction;
  const target = item.target as Record<string, string>;
  try {
    const clients = await t((tx) => buildClients(tx, organisationId, deps.platform, deps.fetch, deps.sleep));
    const org = await t((tx) => tx.organisation.findUniqueOrThrow({ where: { id: organisationId } }));
    const outcome: Record<string, unknown> = {};
    const handover = (kind: string, secret: string) =>
      t((tx) => storeCredential(tx, deps, organisationId, org.dataKeyEnc, item.personId, item.provider, kind, target.username!, secret));

    if (item.provider === "m365") {
      const m = requireClient(clients.m365, "Microsoft 365");
      switch (op) {
        case "reset_password": {
          const pw = temporaryPassword();
          await m.resetPassword(target.identityId!, pw);
          await handover("password_reset", pw);
          outcome.credential = "stored";
          break;
        }
        case "revoke_sessions":
          await m.revokeSessions(target.identityId!);
          break;
        case "create_tap": {
          const tap = await m.createTemporaryAccessPass(target.identityId!, 60, true);
          await handover("temporary_access_pass", tap.pass);
          outcome.credential = "stored";
          outcome.expiresAt = tap.expiresAt;
          break;
        }
        case "remove_auth_method":
          await m.removeAuthMethod(target.identityId!, target.methodPath!, target.methodId!);
          await m.revokeSessions(target.identityId!).catch(() => undefined);
          break;
        default:
          throw new IntegrationError("That action isn't available for Microsoft 365.", "bad_request");
      }
    } else {
      const g = requireClient(clients.google, "Google Workspace");
      switch (op) {
        case "reset_password": {
          const pw = temporaryPassword();
          await g.resetPassword(target.identityId!, pw);
          await handover("password_reset", pw);
          outcome.credential = "stored";
          break;
        }
        case "google_sign_out":
          await g.signOut(target.identityId!);
          break;
        case "google_2sv_off":
          await g.turnOff2sv(target.identityId!);
          await g.signOut(target.identityId!).catch(() => undefined);
          break;
        case "google_backup_codes": {
          const codes = await g.generateBackupCodes(target.identityId!);
          await handover("backup_codes", codes.join("\n"));
          outcome.credential = "stored";
          break;
        }
        default:
          throw new IntegrationError("That action isn't available for Google Workspace.", "bad_request");
      }
    }
    await t(async (tx) => {
      await tx.changeItem.update({ where: { id: item.id }, data: { status: "applied", appliedAt: new Date() } });
      await auditAction(tx, organisationId, run.requestedBy, item, "success", outcome);
    });
    return finish(t, runId, "completed", null, outcome);
  } catch (err) {
    const msg = err instanceof IntegrationError ? err.message : `Unexpected error: ${(err as Error).message}`;
    await t(async (tx) => {
      await tx.changeItem.update({ where: { id: item.id }, data: { status: "failed", error: msg } });
      await auditAction(tx, organisationId, run.requestedBy, item, "failure", { error: msg });
    });
    return finish(t, runId, "failed", msg);
  }
}

async function auditAction(tx: TenantTx, organisationId: string, actor: string | null, item: { op: string; provider: string; personId: string | null; target: unknown; reason: string }, result: "success" | "failure", detail: unknown) {
  await tx.auditEvent.create({
    data: {
      organisationId,
      actorType: actor ? "portal_user" : "system",
      actorId: actor ?? "system",
      action: item.op,
      result,
      targetType: item.provider,
      targetId: item.personId,
      detail: redactDetail({ target: item.target, reason: item.reason, outcome: detail }) as Prisma.InputJsonValue,
    },
  });
}

async function finish(t: <T>(fn: (tx: TenantTx) => Promise<T>) => Promise<T>, runId: string, status: "completed" | "failed", error: string | null, stats: unknown = {}) {
  await t((tx) => tx.syncRun.update({ where: { id: runId }, data: { status, error, finishedAt: new Date(), stats: (stats ?? {}) as Prisma.InputJsonValue } }));
  return { status, error };
}

/** Retry one failed item by queuing a new run holding a copy of it. */
export async function createRetryRun(prisma: PrismaClient, organisationId: string, changeItemId: string, requestedBy: string) {
  return withTenant(prisma, organisationId, async (tx) => {
    const item = await tx.changeItem.findUnique({ where: { id: changeItemId }, include: { run: true } });
    if (!item) throw new IntegrationError("Change not found.", "not_found");
    if (item.status !== "failed") throw new IntegrationError("Only failed changes can be retried.", "conflict");
    const run = await tx.syncRun.create({ data: { organisationId, kind: item.run.kind === "action" ? "action" : "sync", trigger: "retry", requestedBy, scope: { retryOf: item.id } } });
    await tx.changeItem.create({
      data: {
        organisationId,
        runId: run.id,
        seq: 0,
        op: item.op,
        provider: item.provider,
        personId: item.personId,
        target: item.target as Prisma.InputJsonValue,
        reason: `Retry: ${item.reason}`,
        destructive: item.destructive,
        idempotencyKey: `${item.idempotencyKey}:retry:${run.id}`,
      },
    });
    return run;
  });
}

/** Execute a retry run (its single item was copied from a failed one). */
export async function runRetry(deps: SyncDeps, organisationId: string, runId: string) {
  const t = <T>(fn: (tx: TenantTx) => Promise<T>) => withTenant(deps.prisma, organisationId, fn, { timeoutMs: 30_000 });
  const run = await t((tx) => tx.syncRun.findUniqueOrThrow({ where: { id: runId }, include: { items: true } }));
  if (run.items[0]?.op.startsWith("action.")) return runAction(deps, organisationId, runId);
  await t((tx) => tx.syncRun.update({ where: { id: runId }, data: { status: "running", startedAt: new Date() } }));
  const r = await executeRun(deps, organisationId, runId);
  return finish(t, runId, r.failed ? "failed" : "completed", null, r);
}

/**
 * Reveal a stored credential once, to a permitted user. After reveal the
 * ciphertext is wiped, so it can't be shown again.
 */
export async function revealCredential(prisma: PrismaClient, keyRing: SyncDeps["platform"]["keyRing"], organisationId: string, id: string, userId: string) {
  return withTenant(prisma, organisationId, async (tx) => {
    const c = await tx.credentialHandover.findUnique({ where: { id } });
    if (!c) throw new IntegrationError("Credential not found.", "not_found");
    if (c.revealedAt || !c.secretEnc) throw new IntegrationError("This credential has already been shown and can't be shown again.", "gone");
    if (c.expiresAt < new Date()) throw new IntegrationError("This credential has expired. Reset the password again to get a new one.", "gone");
    const org = await tx.organisation.findUniqueOrThrow({ where: { id: organisationId } });
    const secret = keyRing.decrypt(organisationId, org.dataKeyEnc!, c.secretEnc);
    await tx.credentialHandover.update({ where: { id }, data: { revealedAt: new Date(), revealedBy: userId, secretEnc: null } });
    await tx.auditEvent.create({
      data: { organisationId, actorType: "portal_user", actorId: userId, action: "credential.revealed", result: "success", targetType: "credential", targetId: id, detail: { kind: c.kind, username: c.username } },
    });
    return { kind: c.kind, username: c.username, secret };
  });
}

/** Remove expired credentials (run by the scheduler). */
export async function purgeExpiredCredentials(prisma: PrismaClient, organisationId: string) {
  return withTenant(prisma, organisationId, (tx) => tx.credentialHandover.updateMany({ where: { expiresAt: { lt: new Date() }, secretEnc: { not: null } }, data: { secretEnc: null } }));
}
