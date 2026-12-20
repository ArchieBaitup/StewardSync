import { createHash } from "node:crypto";
import { redactDetail } from "@stewardsync/core";
import type { Prisma, PrismaClient, TenantTx } from "@stewardsync/db";
import { withTenant } from "@stewardsync/db";
import { IntegrationError, type GoogleClient, type M365Client, type PwshJob } from "@stewardsync/integrations";
import { syncCalendar, type EventMap } from "./calendar";
import { buildClients, requireClient, type OrgClients } from "./clients";
import type { PlatformConfig } from "./env";
import { temporaryPassword } from "./passwords";

export interface ExecutorDeps {
  prisma: PrismaClient;
  platform: PlatformConfig;
  /** Runs a PowerShell job and resolves with its result (or throws). */
  runPwsh: (job: PwshJob) => Promise<unknown>;
  fetch?: (input: string, init?: RequestInit) => Promise<Response>;
  /** Override for rate-limit waits (tests). */
  sleep?: (ms: number) => Promise<void>;
}

type Item = Awaited<ReturnType<TenantTx["changeItem"]["findMany"]>>[number];
type Target = Record<string, any>;

/**
 * Execute the planned items of one run, in order. Each item checks current
 * state where it can (idempotent), records what we now own in the ledger,
 * and writes an audit event. A failed item doesn't stop the others, except
 * that later items for a user whose creation failed are skipped.
 */
export async function executeRun(deps: ExecutorDeps, organisationId: string, runId: string): Promise<{ applied: number; failed: number; skipped: number }> {
  const t = <T>(fn: (tx: TenantTx) => Promise<T>) => withTenant(deps.prisma, organisationId, fn, { timeoutMs: 30_000 });
  const items = await t((tx) => tx.changeItem.findMany({ where: { runId, status: "planned" }, orderBy: { seq: "asc" } }));
  const clients = await t((tx) => buildClients(tx, organisationId, deps.platform, deps.fetch, deps.sleep));
  const org = await t((tx) => tx.organisation.findUniqueOrThrow({ where: { id: organisationId } }));
  const failedRefs = new Set<string>();
  let applied = 0;
  let failed = 0;
  let skipped = 0;

  for (const item of items) {
    const target = item.target as Target;
    const ref = (target.identityRef ?? target.identityId) as string | undefined;
    if (ref && failedRefs.has(ref)) {
      await t((tx) => tx.changeItem.update({ where: { id: item.id }, data: { status: "skipped", error: "Skipped because creating the account failed." } }));
      skipped++;
      continue;
    }
    try {
      const result = await executeItem(deps, t, clients, organisationId, org.dataKeyEnc, item);
      await t(async (tx) => {
        await tx.changeItem.update({ where: { id: item.id }, data: { status: "applied", appliedAt: new Date(), error: null } });
        await audit(tx, organisationId, item, "success", result);
      });
      applied++;
    } catch (err) {
      const message = err instanceof IntegrationError ? err.message : `Unexpected error: ${(err as Error).message}`;
      if (item.op === "create_user" && target.identityRef) failedRefs.add(target.identityRef);
      await t(async (tx) => {
        await tx.changeItem.update({ where: { id: item.id }, data: { status: "failed", error: message } });
        await audit(tx, organisationId, item, "failure", { error: message, code: err instanceof IntegrationError ? err.code : "internal" });
      });
      failed++;
    }
  }
  return { applied, failed, skipped };
}

async function audit(tx: TenantTx, organisationId: string, item: Item, result: "success" | "failure", detail: unknown) {
  await tx.auditEvent.create({
    data: {
      organisationId,
      actorType: "system",
      actorId: `run:${item.runId}`,
      action: `change.${item.op}`,
      result,
      targetType: item.provider,
      targetId: item.personId,
      detail: redactDetail({ target: item.target, reason: item.reason, outcome: detail }) as Prisma.InputJsonValue,
    },
  });
}

async function resolveIdentity(tx: TenantTx, provider: string, ref: string): Promise<{ externalId: string; username: string; primaryEmail: string | null; id: string }> {
  if (ref.startsWith("new:")) {
    const [, , personId] = ref.split(":");
    const i = await tx.cloudIdentity.findFirst({ where: { provider: provider as "m365" | "google", personId: personId!, createdByUs: true }, orderBy: { seenAt: "desc" } });
    if (!i) throw new IntegrationError("The new account for this person hasn't been created yet.", "pending_create");
    return i;
  }
  const i = await tx.cloudIdentity.findFirst({ where: { provider: provider as "m365" | "google", externalId: ref } });
  if (!i) throw new IntegrationError("The account is no longer in the directory.", "not_found");
  return i;
}

async function resolveGroup(tx: TenantTx, ref: string): Promise<string> {
  if (!ref.startsWith("newgroup:")) return ref;
  const m = await tx.tagGroupMapping.findUnique({ where: { id: ref.slice("newgroup:".length) } });
  if (!m?.cloudGroupExternalId) throw new IntegrationError("The group for this mapping hasn't been created yet.", "pending_group");
  return m.cloudGroupExternalId;
}

async function ledgerUpsert(tx: TenantTx, organisationId: string, e: { provider: string; kind: string; subjectRef: string; targetRef: string; ownerType: string; ownerId: string | null; value?: string | null }) {
  await tx.managedResource.upsert({
    where: { organisationId_provider_kind_subjectRef_targetRef: { organisationId, provider: e.provider, kind: e.kind, subjectRef: e.subjectRef, targetRef: e.targetRef } },
    create: { organisationId, ...e, value: e.value ?? null },
    update: { ownerType: e.ownerType, ownerId: e.ownerId, value: e.value ?? null, lostEligibilityAt: null },
  });
}

async function ledgerDelete(tx: TenantTx, e: { provider: string; kind: string; subjectRef: string; targetRef: string }) {
  await tx.managedResource.deleteMany({ where: e });
}

function cloud(clients: OrgClients, provider: string): { m365?: M365Client; google?: GoogleClient } {
  if (provider === "m365") return { m365: requireClient(clients.m365, "Microsoft 365") };
  if (provider === "google") return { google: requireClient(clients.google, "Google Workspace") };
  throw new IntegrationError(`Unknown provider ${provider}`, "bad_provider");
}

async function executeItem(
  deps: ExecutorDeps,
  t: <T>(fn: (tx: TenantTx) => Promise<T>) => Promise<T>,
  clients: OrgClients,
  organisationId: string,
  dataKeyEnc: string | null,
  item: Item,
): Promise<unknown> {
  const target = item.target as Target;
  const owner = (target.__owner ?? null) as { type: string; id: string } | null;
  const ownerType = owner?.type ?? "rule";
  const ownerId = owner?.id ?? null;
  const p = item.provider;

  switch (item.op) {
    case "create_user": {
      const c = cloud(clients, p);
      // Idempotency: if an account with this username already exists, link it instead of creating.
      const existing = await t((tx) => tx.cloudIdentity.findFirst({ where: { provider: p as "m365" | "google", username: { equals: target.username, mode: "insensitive" } } }));
      if (existing) throw new IntegrationError(`${target.username} already exists. Link it in the matching centre instead.`, "exists");
      const password = temporaryPassword();
      const created = c.m365
        ? await c.m365.createUser({ username: target.username, givenName: target.givenName, surname: target.surname, displayName: target.displayName, initialPassword: password, usageLocation: target.usageLocation ?? clients.m365Config?.defaultUsageLocation ?? "GB" })
        : await c.google!.createUser({ username: target.username, givenName: target.givenName, surname: target.surname, displayName: target.displayName, initialPassword: password, ...(target.orgUnitPath ? { orgUnitPath: target.orgUnitPath } : {}) });
      await t(async (tx) => {
        const row = await tx.cloudIdentity.create({
          data: {
            organisationId,
            provider: p as "m365" | "google",
            externalId: created.externalId,
            personId: item.personId,
            username: created.username,
            primaryEmail: created.primaryEmail?.toLowerCase() ?? created.username.toLowerCase(),
            givenName: created.givenName,
            surname: created.surname,
            displayName: created.displayName,
            createdByUs: true,
          },
        });
        await tx.identityLink.create({ data: { organisationId, personId: item.personId!, cloudIdentityId: row.id, method: "created", status: "active", decidedBy: "system", decidedAt: new Date(), reason: item.reason } });
        await ledgerUpsert(tx, organisationId, { provider: p, kind: "account", subjectRef: created.externalId, targetRef: "account", ownerType, ownerId });
        await storeCredential(tx, deps, organisationId, dataKeyEnc, item.personId, p, "initial_password", created.username, password);
      });
      return { externalId: created.externalId, username: created.username };
    }
    case "link_identity": {
      await t(async (tx) => {
        if (target.pairMappingId) await ledgerUpsert(tx, organisationId, { provider: p, kind: "mapping_pair", subjectRef: target.identityId, targetRef: target.pairMappingId, ownerType: "mapping", ownerId: target.pairMappingId });
        else await ledgerUpsert(tx, organisationId, { provider: p, kind: "account", subjectRef: target.identityId, targetRef: "account", ownerType, ownerId });
      });
      return null;
    }
    case "update_user": {
      const c = cloud(clients, p);
      if (c.m365) await c.m365.updateUser(target.identityId, target.patch);
      else await c.google!.updateUser(target.identityId, target.patch);
      await t((tx) => tx.cloudIdentity.updateMany({ where: { provider: p as "m365", externalId: target.identityId }, data: target.patch }));
      return null;
    }
    case "enable_user":
    case "disable_user": {
      const enabled = item.op === "enable_user";
      const c = cloud(clients, p);
      if (c.m365) await c.m365.setEnabled(target.identityId, enabled);
      else await c.google!.setEnabled(target.identityId, enabled);
      await t(async (tx) => {
        await tx.cloudIdentity.updateMany({ where: { provider: p as "m365", externalId: target.identityId }, data: { accountEnabled: enabled } });
        if (!enabled) await tx.managedResource.updateMany({ where: { provider: p, kind: "account", subjectRef: target.identityId }, data: { value: target.adminHold ? "admin_hold" : "disabled" } });
        else await tx.managedResource.updateMany({ where: { provider: p, kind: "account", subjectRef: target.identityId }, data: { value: null, lostEligibilityAt: null } });
      });
      if (!enabled && p === "m365") await clients.m365!.revokeSessions(target.identityId).catch(() => undefined);
      return null;
    }
    case "assign_licence":
    case "remove_licence": {
      const c = cloud(clients, p);
      const ident = await t((tx) => resolveIdentity(tx, p, target.identityRef ?? target.identityId));
      if (item.op === "assign_licence") {
        if (c.m365) await c.m365.assignLicence(ident.externalId, target.skuId);
        else await c.google!.assignLicence(ident.primaryEmail ?? ident.username, target.skuId);
        await t((tx) => ledgerUpsert(tx, organisationId, { provider: p, kind: "licence", subjectRef: ident.externalId, targetRef: target.skuId, ownerType, ownerId }));
      } else {
        if (c.m365) await c.m365.removeLicence(ident.externalId, target.skuId);
        else await c.google!.removeLicence(ident.primaryEmail ?? ident.username, target.skuId);
        await t((tx) => ledgerDelete(tx, { provider: p, kind: "licence", subjectRef: ident.externalId, targetRef: target.skuId }));
      }
      return null;
    }
    case "create_group": {
      const c = cloud(clients, p);
      const g = c.m365
        ? await c.m365.createGroup(target.name, target.groupType === "m365" ? "m365" : "security")
        : await c.google!.createGroup(target.name, `${String(target.name).toLowerCase().replace(/[^a-z0-9]+/g, "-")}@${clients.googleConfig!.domain}`);
      await t(async (tx) => {
        await tx.cloudGroup.create({ data: { organisationId, provider: p as "m365", externalId: g.externalId, name: g.name, email: g.email, groupType: g.groupType, createdByUs: true } });
        await tx.tagGroupMapping.update({ where: { id: target.mappingId }, data: { cloudGroupExternalId: g.externalId } });
      });
      return { groupId: g.externalId };
    }
    case "add_group_member":
    case "remove_group_member": {
      const c = cloud(clients, p);
      const ident = await t((tx) => resolveIdentity(tx, p, target.identityRef ?? target.identityId));
      const groupId = await t((tx) => resolveGroup(tx, target.groupRef ?? target.groupId));
      const group = await t((tx) => tx.cloudGroup.findFirst({ where: { provider: p as "m365", externalId: groupId } }));
      const isExchangeGroup = p === "m365" && (group?.groupType === "distribution" || group?.groupType === "mail_security");
      if (item.op === "add_group_member") {
        if (isExchangeGroup) await deps.runPwsh({ type: "exo.dlAddMember", ...exoTarget(clients), group: group!.email ?? groupId, member: ident.username });
        else if (c.m365) await c.m365.addGroupMember(groupId, ident.externalId);
        else await c.google!.addGroupMember(groupId, ident.externalId);
        await t(async (tx) => {
          await ledgerUpsert(tx, organisationId, { provider: p, kind: "membership", subjectRef: ident.externalId, targetRef: groupId, ownerType, ownerId });
          if (ownerType === "mapping" && ownerId) {
            const m = await tx.tagGroupMapping.findUnique({ where: { id: ownerId } });
            if (m?.direction === "bidirectional") await ledgerUpsert(tx, organisationId, { provider: p, kind: "mapping_pair", subjectRef: ident.externalId, targetRef: ownerId, ownerType: "mapping", ownerId });
          }
          if (group) await tx.cloudGroup.update({ where: { id: group.id }, data: { memberIds: [...new Set([...group.memberIds, ident.externalId])] } });
        });
      } else {
        if (isExchangeGroup) await deps.runPwsh({ type: "exo.dlRemoveMember", ...exoTarget(clients), group: group!.email ?? groupId, member: ident.username });
        else if (c.m365) await c.m365.removeGroupMember(groupId, ident.externalId);
        else await c.google!.removeGroupMember(groupId, ident.externalId);
        await t(async (tx) => {
          await ledgerDelete(tx, { provider: p, kind: "membership", subjectRef: ident.externalId, targetRef: groupId });
          await tx.managedResource.deleteMany({ where: { provider: p, kind: "mapping_pair", subjectRef: ident.externalId } });
          if (group) await tx.cloudGroup.update({ where: { id: group.id }, data: { memberIds: group.memberIds.filter((x) => x !== ident.externalId) } });
        });
      }
      return null;
    }
    case "add_alias":
    case "remove_alias": {
      const c = cloud(clients, p);
      const ident = await t((tx) => resolveIdentity(tx, p, target.identityRef ?? target.identityId));
      const add = item.op === "add_alias";
      if (c.m365) {
        if (!clients.m365Config?.exchangeEnabled) throw new IntegrationError("Exchange Online management is not enabled for this organisation, so aliases can't be changed.", "exchange_disabled");
        await deps.runPwsh({ type: add ? "exo.addAlias" : "exo.removeAlias", ...exoTarget(clients), identity: ident.username, address: target.address });
      } else if (add) await c.google!.addAlias(ident.externalId, target.address);
      else await c.google!.removeAlias(ident.externalId, target.address);
      await t(async (tx) => {
        const row = await tx.cloudIdentity.findUniqueOrThrow({ where: { id: ident.id } });
        const aliases = add ? [...new Set([...row.aliases, String(target.address).toLowerCase()])] : row.aliases.filter((a) => a !== String(target.address).toLowerCase());
        await tx.cloudIdentity.update({ where: { id: ident.id }, data: { aliases } });
        if (add) await ledgerUpsert(tx, organisationId, { provider: p, kind: "alias", subjectRef: ident.externalId, targetRef: String(target.address).toLowerCase(), ownerType, ownerId });
        else await ledgerDelete(tx, { provider: p, kind: "alias", subjectRef: ident.externalId, targetRef: String(target.address).toLowerCase() });
      });
      return null;
    }
    case "set_photo": {
      const c = cloud(clients, p);
      const src = requireClient(clients.source, "The source system");
      const ident = await t((tx) => resolveIdentity(tx, p, target.identityRef));
      const img = await src.downloadImage(target.imageUrl);
      if (!/^image\/(jpeg|png)/.test(img.contentType)) throw new IntegrationError("The profile photo isn't a JPEG or PNG image.", "bad_image");
      if (img.bytes.byteLength > 4 * 1024 * 1024) throw new IntegrationError("The profile photo is larger than 4 MB.", "image_too_large");
      if (c.m365) await c.m365.setPhoto(ident.externalId, img.bytes, img.contentType);
      else await c.google!.setPhoto(ident.externalId, img.bytes, img.contentType);
      await t((tx) => tx.cloudIdentity.update({ where: { id: ident.id }, data: { photoHash: target.version } }));
      return { bytes: img.bytes.byteLength };
    }
    case "write_back_email": {
      const src = requireClient(clients.source, "The source system");
      const r = await src.setContactEmailPreservingPrevious(target.contactId, target.email);
      await t(async (tx) => {
        await ledgerUpsert(tx, organisationId, { provider: "source", kind: "source_email", subjectRef: target.contactId, targetRef: "email", ownerType: "rule", ownerId, value: target.email });
        await tx.sourceRecord.updateMany({ where: { recordType: "contact", externalId: target.contactId }, data: { email: String(target.email).toLowerCase() } });
      });
      return { changed: r.changed, previousKeptInNote: Boolean(r.previous) };
    }
    case "add_tag_member":
    case "remove_tag_member": {
      const src = requireClient(clients.source, "The source system");
      const add = item.op === "add_tag_member";
      if (add) await src.addTagMember(target.tagId, target.contactId);
      else await src.removeTagMember(target.tagId, target.contactId);
      await t(async (tx) => {
        const tag = await tx.sourceTag.findFirst({ where: { externalId: target.tagId } });
        if (tag) await tx.sourceTag.update({ where: { id: tag.id }, data: { memberIds: add ? [...new Set([...tag.memberIds, target.contactId])] : tag.memberIds.filter((x) => x !== target.contactId) } });
        const mapping = await tx.tagGroupMapping.findUnique({ where: { id: target.mappingId } });
        const ident = item.personId ? await tx.cloudIdentity.findFirst({ where: { personId: item.personId, provider: mapping?.provider ?? "m365" } }) : null;
        if (add) {
          await ledgerUpsert(tx, organisationId, { provider: "source", kind: "source_tag", subjectRef: target.contactId, targetRef: target.tagId, ownerType: "mapping", ownerId: target.mappingId });
          if (mapping?.direction === "bidirectional" && ident) await ledgerUpsert(tx, organisationId, { provider: mapping.provider, kind: "mapping_pair", subjectRef: ident.externalId, targetRef: mapping.id, ownerType: "mapping", ownerId: mapping.id });
        } else {
          await ledgerDelete(tx, { provider: "source", kind: "source_tag", subjectRef: target.contactId, targetRef: target.tagId });
          if (ident && mapping) await ledgerDelete(tx, { provider: mapping.provider, kind: "mapping_pair", subjectRef: ident.externalId, targetRef: mapping.id });
        }
      });
      return null;
    }
    case "sync_calendar": {
      if (!dataKeyEnc) throw new IntegrationError("Organisation keys are missing.", "no_key");
      const ident = await t((tx) => resolveIdentity(tx, p, target.identityRef));
      const { user, cal } = await t(async (tx) => ({
        user: await tx.sourceRecord.findFirst({ where: { recordType: "user", externalId: target.userExternalId } }),
        cal: await tx.calendarSync.findUnique({ where: { organisationId_personId_provider: { organisationId, personId: item.personId!, provider: p as "m365" } } }),
      }));
      if (cal && !cal.enabled) return { skipped: "calendar sync turned off for this person" };
      if (!user?.icalUrlEnc) throw new IntegrationError("This person has no personal calendar feed in the source.", "no_feed");
      const feedUrl = deps.platform.keyRing.decrypt(organisationId, dataKeyEnc, user.icalUrlEnc);
      try {
        const r = await syncCalendar({
          feedUrl,
          provider: p as "m365" | "google",
          m365: clients.m365,
          google: clients.google,
          userKey: p === "m365" ? ident.externalId : (ident.primaryEmail ?? ident.username),
          calendarId: cal?.calendarId ?? null,
          eventMap: (cal?.eventMap ?? {}) as EventMap,
          ...(deps.fetch ? { fetch: deps.fetch } : {}),
        });
        await t((tx) =>
          tx.calendarSync.upsert({
            where: { organisationId_personId_provider: { organisationId, personId: item.personId!, provider: p as "m365" } },
            create: { organisationId, personId: item.personId!, provider: p as "m365", calendarId: r.calendarId, eventMap: r.eventMap as Prisma.InputJsonValue, status: "ok", lastRunAt: new Date() },
            update: { calendarId: r.calendarId, eventMap: r.eventMap as Prisma.InputJsonValue, status: "ok", error: null, lastRunAt: new Date() },
          }),
        );
        return { created: r.created, updated: r.updated, deleted: r.deleted };
      } catch (err) {
        await t((tx) =>
          tx.calendarSync.upsert({
            where: { organisationId_personId_provider: { organisationId, personId: item.personId!, provider: p as "m365" } },
            create: { organisationId, personId: item.personId!, provider: p as "m365", status: "error", error: (err as Error).message, lastRunAt: new Date() },
            update: { status: "error", error: (err as Error).message, lastRunAt: new Date() },
          }),
        );
        throw err;
      }
    }
    case "provision_onedrive": {
      const cfg = clients.m365Config;
      if (!cfg?.sharepointAdminUrl) throw new IntegrationError("Set the SharePoint admin URL in the Microsoft 365 integration to pre-provision OneDrive.", "no_spo_url");
      const ident = await t((tx) => resolveIdentity(tx, "m365", target.identityRef));
      await deps.runPwsh({ type: "spo.requestPersonalSite", ...exoTarget(clients), sharepointAdminUrl: cfg.sharepointAdminUrl, userPrincipalNames: [ident.username] });
      return { requested: ident.username };
    }
    default:
      throw new IntegrationError(`Unknown change ${item.op}`, "bad_op");
  }
}

export async function storeCredential(tx: TenantTx, deps: { platform: PlatformConfig }, organisationId: string, dataKeyEnc: string | null, personId: string | null, provider: string, kind: string, username: string, secret: string) {
  if (!dataKeyEnc) throw new IntegrationError("Organisation keys are missing.", "no_key");
  await tx.credentialHandover.create({
    data: {
      organisationId,
      personId,
      provider,
      kind,
      username,
      secretEnc: deps.platform.keyRing.encrypt(organisationId, dataKeyEnc, secret),
      expiresAt: new Date(Date.now() + 7 * 86400_000),
    },
  });
}

/** Tenant fields every PowerShell job needs. */
function exoTarget(clients: OrgClients): { tenantId: string; organization: string } {
  const cfg = requireClient(clients.m365Config, "Microsoft 365");
  if (!cfg.initialDomain) throw new IntegrationError("The Microsoft 365 connection doesn't know the tenant's .onmicrosoft.com domain yet. Test the connection again in Integrations.", "no_initial_domain");
  return { tenantId: cfg.tenantId, organization: cfg.initialDomain };
}

export function hashOf(s: string): string {
  return createHash("sha256").update(s).digest("hex");
}
