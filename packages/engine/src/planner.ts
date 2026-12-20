import type { CloudProvider } from "@stewardsync/integrations";
import type {
  CloudGroupInput,
  EngineIdentity,
  EngineMapping,
  EnginePerson,
  EngineRule,
  EngineSettings,
  ManagedEntry,
  PlannedChange,
  SourceTagInput,
  UsernamePolicyInput,
} from "./model";
import { DEFAULT_AUTHORITY } from "./model";
import { applicableRules } from "./rules";
import { generateUsername, renderPattern } from "./usernames";

export interface PlanInput {
  providers: CloudProvider[];
  settings: EngineSettings;
  rules: EngineRule[];
  mappings: EngineMapping[];
  people: EnginePerson[];
  identities: EngineIdentity[];
  groups: CloudGroupInput[];
  tags: SourceTagInput[];
  ledger: ManagedEntry[];
  usernamePolicies: UsernamePolicyInput[];
  /** False if any source page failed: destructive changes are then dropped. */
  sourceComplete: boolean;
  /** Managed-person count from the last successful run, for sanity checks. */
  previousEligibleCount: number | null;
  now: Date;
  /** Limit planning to these people (per-person sync). */
  onlyPersonIds?: string[];
}

export interface PlanResult {
  changes: PlannedChange[];
  warnings: string[];
  /** True when destructive changes were held for approval. */
  held: boolean;
  heldReason: string | null;
  stats: { eligible: number; creates: number; updates: number; destructive: number; destructivePeople: number; warnings: number };
  eligibility: { markLost: string[]; clearLost: string[] };
}

const key = (...parts: (string | number | null | undefined)[]) => parts.map((p) => p ?? "").join(":");
const ledgerKey = (e: Pick<ManagedEntry, "provider" | "kind" | "subjectRef" | "targetRef">) => key(e.provider, e.kind, e.subjectRef, e.targetRef);

export function planChanges(input: PlanInput): PlanResult {
  const authority = { ...DEFAULT_AUTHORITY, ...input.settings.attributeAuthority };
  const changes: PlannedChange[] = [];
  const warnings: string[] = [];
  const seen = new Set<string>();
  const push = (c: PlannedChange) => {
    if (seen.has(c.idempotencyKey)) return;
    seen.add(c.idempotencyKey);
    changes.push(c);
  };

  const scope = input.onlyPersonIds ? new Set(input.onlyPersonIds) : null;
  const people = input.people.filter((p) => !scope || scope.has(p.personId));
  const personById = new Map(input.people.map((p) => [p.personId, p]));
  const identityOf = new Map<string, EngineIdentity>(); // provider|personId
  for (const i of input.identities) if (i.personId && i.missingSince == null) identityOf.set(`${i.provider}|${i.personId}`, i);
  const groupById = new Map(input.groups.map((g) => [`${g.provider}|${g.externalId}`, g]));
  const ledgerByKey = new Map(input.ledger.map((e) => [ledgerKey(e), e]));

  // Every address in use, per provider, for collision checks.
  const taken = new Map<CloudProvider, Set<string>>();
  for (const p of input.providers) taken.set(p, new Set());
  for (const i of input.identities) {
    const t = taken.get(i.provider);
    if (!t) continue;
    for (const a of [i.username, i.primaryEmail, ...i.aliases]) if (a) t.add(a.toLowerCase());
  }

  // Desired memberships / licences / aliases across all owners.
  type Want = { owner: { type: "rule" | "mapping"; id: string }; reason: string; personId: string };
  const wantMember = new Map<string, Want>(); // provider|identityRef|groupRef
  const wantLicence = new Map<string, Want>();
  const wantAlias = new Map<string, Want>();
  let eligibleCount = 0;
  const markLost: string[] = [];
  const clearLost: string[] = [];

  for (const person of people) {
    if (person.status !== "managed" || !person.contact) continue;
    const rules = applicableRules(input.rules, person);
    for (const provider of input.providers) {
      const accountActions = rules.flatMap((r) => r.actions.filter((a) => a.type === "ensure_account" && a.provider === provider).map((a) => ({ rule: r, action: a as Extract<typeof a, { type: "ensure_account" }> })));
      const identity = identityOf.get(`${provider}|${person.personId}`) ?? null;
      const eligible = accountActions.length > 0;
      if (eligible) eligibleCount++;

      if (!eligible) {
        if (identity) planOffboarding(person, provider, identity);
        continue;
      }
      const owningRule = accountActions[0]!.rule;
      let identityRef: string;
      let isNew = false;

      if (!identity) {
        const create = accountActions.find((a) => a.action.createIfMissing);
        if (!create) {
          warnings.push(`${person.displayName} is eligible for ${label(provider)} but has no linked account, and the rule doesn't create one. Link an account in the matching centre.`);
          continue;
        }
        const policy = input.usernamePolicies.find((u) => u.provider === provider);
        if (!policy) {
          warnings.push(`No username policy is set for ${label(provider)}, so no account was created for ${person.displayName}.`);
          continue;
        }
        const username = generateUsername(policy.pattern, policy.domain, person.contact.firstName, person.contact.lastName, taken.get(provider)!);
        identityRef = `new:${provider}:${person.personId}`;
        isNew = true;
        push({
          op: "create_user",
          provider,
          personId: person.personId,
          target: {
            identityRef,
            username,
            givenName: person.contact.firstName,
            surname: person.contact.lastName,
            displayName: `${person.contact.firstName} ${person.contact.lastName}`.trim(),
            orgUnitPath: create.action.orgUnitPath ?? null,
            usageLocation: create.action.usageLocation ?? null,
          },
          reason: `${owningRule.name}: ${person.displayName} is eligible and has no ${label(provider)} account`,
          destructive: false,
          owner: { type: "rule", id: create.rule.id },
          idempotencyKey: key("create_user", provider, person.personId),
          requiresApproval: create.action.requireApproval === true,
        });
      } else {
        identityRef = identity.externalId;
        const acct = ledgerByKey.get(key(provider, "account", identity.externalId, "account"));
        if (acct?.lostEligibilityAt) clearLost.push(ledgerKey(acct));
        if (!acct) {
          push({
            op: "link_identity",
            provider,
            personId: person.personId,
            target: { identityId: identity.externalId },
            reason: `${owningRule.name} now manages ${identity.username}`,
            destructive: false,
            owner: { type: "rule", id: owningRule.id },
            idempotencyKey: key("manage", provider, identity.externalId),
          });
        }
        if (!identity.accountEnabled && acct?.value === "admin_hold") {
          warnings.push(`${identity.username} was disabled by an administrator, so it stays disabled until someone re-enables it in the portal.`);
        } else if (!identity.accountEnabled && (acct || identity.createdByUs)) {
          push({
            op: "enable_user",
            provider,
            personId: person.personId,
            target: { identityId: identity.externalId, username: identity.username },
            reason: `${person.displayName} is eligible again`,
            destructive: false,
            owner: { type: "rule", id: owningRule.id },
            idempotencyKey: key("enable", provider, identity.externalId),
          });
        }
        // Names follow the source only where the source owns them.
        const patch: Record<string, string> = {};
        if (authority.firstName === "source" && person.contact.firstName && person.contact.firstName !== (identity.givenName ?? "")) patch.givenName = person.contact.firstName;
        if (authority.lastName === "source" && person.contact.lastName && person.contact.lastName !== (identity.surname ?? "")) patch.surname = person.contact.lastName;
        const dn = `${person.contact.firstName} ${person.contact.lastName}`.trim();
        if (provider === "m365" && authority.displayName === "source" && dn && dn !== (identity.displayName ?? "")) patch.displayName = dn;
        if (Object.keys(patch).length > 0) {
          push({
            op: "update_user",
            provider,
            personId: person.personId,
            target: { identityId: identity.externalId, username: identity.username, patch, before: { givenName: identity.givenName, surname: identity.surname, displayName: identity.displayName } },
            reason: `Names are owned by the source and have changed there`,
            destructive: false,
            idempotencyKey: key("update", provider, identity.externalId, JSON.stringify(patch)),
          });
        }
      }

      for (const r of rules) {
        for (const a of r.actions) {
          if ("provider" in a && a.provider !== provider) continue;
          const want: Want = { owner: { type: "rule", id: r.id }, reason: r.name, personId: person.personId };
          if (a.type === "assign_licence") {
            const k = `${provider}|${identityRef}|${a.skuId}`;
            if (!wantLicence.has(k)) wantLicence.set(k, want);
          } else if (a.type === "add_to_group") {
            const k = `${provider}|${identityRef}|${a.groupId}`;
            if (!wantMember.has(k)) wantMember.set(k, want);
          } else if (a.type === "add_alias") {
            const addr = renderAlias(a.pattern, person);
            if (addr) {
              const k = `${provider}|${identityRef}|${addr}`;
              if (!wantAlias.has(k)) wantAlias.set(k, want);
            }
          } else if (a.type === "sync_photo" && input.settings.photoSync && person.contact.imageUrl) {
            const version = person.contact.imageUploadedAt ?? person.contact.imageUrl;
            if (isNew || identity?.photoHash !== version) {
              push({
                op: "set_photo",
                provider,
                personId: person.personId,
                target: { identityRef, imageUrl: person.contact.imageUrl, version },
                reason: `${r.name}: profile photo from the source`,
                destructive: false,
                idempotencyKey: key("photo", provider, identityRef, version),
              });
            }
          } else if (a.type === "write_back_email" && input.settings.emailWriteBack && (isNew || identity?.createdByUs)) {
            const planned = isNew ? (changes.find((c) => c.op === "create_user" && c.target.identityRef === identityRef)?.target.username as string) : identity!.primaryEmail ?? identity!.username;
            if (planned && planned.toLowerCase() !== (person.contact.email ?? "").toLowerCase()) {
              push({
                op: "write_back_email",
                provider: "source",
                personId: person.personId,
                target: { contactId: person.contact.externalId, email: planned, identityRef },
                reason: `${r.name}: new organisation address becomes the contact's main email (previous address kept in a note)`,
                destructive: false,
                idempotencyKey: key("writeback", person.contact.externalId, planned),
              });
            }
          } else if (a.type === "sync_calendar" && person.user?.hasIcalFeed) {
            push({
              op: "sync_calendar",
              provider,
              personId: person.personId,
              target: { identityRef, userExternalId: person.user.externalId },
              reason: `${r.name}: personal calendar feed`,
              destructive: false,
              idempotencyKey: key("calendar", provider, person.personId),
            });
          } else if (a.type === "provision_onedrive" && provider === "m365" && isNew) {
            push({
              op: "provision_onedrive",
              provider,
              personId: person.personId,
              target: { identityRef },
              reason: `${r.name}: pre-provision OneDrive`,
              destructive: false,
              idempotencyKey: key("onedrive", person.personId),
            });
          }
        }
      }
    }
  }

  function planOffboarding(person: EnginePerson, provider: CloudProvider, identity: EngineIdentity) {
    const acct = ledgerByKey.get(key(provider, "account", identity.externalId, "account"));
    if (!acct || acct.ownerType !== "rule") return; // we never touch accounts we don't manage
    if (input.settings.offboardingGraceDays > 0) {
      if (!acct.lostEligibilityAt) {
        markLost.push(ledgerKey(acct));
        warnings.push(`${person.displayName} is no longer eligible for ${label(provider)}; access will be removed after ${input.settings.offboardingGraceDays} day(s).`);
        return;
      }
      const days = (input.now.getTime() - new Date(acct.lostEligibilityAt).getTime()) / 86400_000;
      if (days < input.settings.offboardingGraceDays) return;
    }
    if (input.settings.offboardingAction === "disable" && identity.accountEnabled) {
      push({
        op: "disable_user",
        provider,
        personId: person.personId,
        target: { identityId: identity.externalId, username: identity.username },
        reason: `${person.displayName} is no longer eligible: disable the account (mailbox and files are kept)`,
        destructive: true,
        idempotencyKey: key("disable", provider, identity.externalId),
      });
    }
  }

  // Tag <-> group mappings.
  for (const m of input.mappings) {
    if (!m.enabled || m.direction === "manual" || !input.providers.includes(m.provider)) continue;
    const tag = input.tags.find((t) => t.externalId === m.sourceTagExternalId);
    if (!tag) {
      warnings.push(`Mapping skipped: the source tag ${m.sourceTagExternalId} was not found. Nothing was removed.`);
      continue;
    }
    let groupRef = m.cloudGroupExternalId;
    let group = groupRef ? groupById.get(`${m.provider}|${groupRef}`) : undefined;
    if (!group) {
      if (!m.createMissing) {
        warnings.push(`Mapping for tag "${tag.name}" skipped: its ${label(m.provider)} group no longer exists.`);
        continue;
      }
      groupRef = `newgroup:${m.id}`;
      push({
        op: "create_group",
        provider: m.provider,
        personId: null,
        target: { groupRef, mappingId: m.id, name: m.groupName ?? tag.name, groupType: m.groupType ?? (m.provider === "google" ? "google" : "security") },
        reason: `Create a group for tag "${tag.name}"`,
        destructive: false,
        owner: { type: "mapping", id: m.id },
        idempotencyKey: key("create_group", m.id),
      });
    }
    if (group?.isDynamic) {
      warnings.push(`"${group.name}" is a dynamic group; its membership is managed by Microsoft and can't be synchronised.`);
      continue;
    }
    const groupMembers = new Set(group?.memberIds ?? []);
    const tagMembers = new Set(tag.memberContactIds);
    const owner = { type: "mapping" as const, id: m.id };

    for (const person of input.people) {
      if (person.status !== "managed" || !person.contact) continue;
      if (scope && !scope.has(person.personId)) continue;
      const identity = identityOf.get(`${m.provider}|${person.personId}`);
      const newRef = `new:${m.provider}:${person.personId}`;
      const willCreate = changes.some((c) => c.op === "create_user" && c.target.identityRef === newRef);
      const ref = identity?.externalId ?? (willCreate ? newRef : null);
      if (!ref) continue;
      const inTag = tagMembers.has(person.contact.externalId);
      const inGroup = identity ? groupMembers.has(identity.externalId) : false;

      if (m.direction === "source_to_cloud" && inTag) {
        const k = `${m.provider}|${ref}|${groupRef}`;
        if (!wantMember.has(k)) wantMember.set(k, { owner, reason: `tag "${tag.name}"`, personId: person.personId });
      }
      if (m.direction === "cloud_to_source" && identity) {
        if (inGroup && !inTag) planTagAdd(tag, person, m, `member of "${group?.name}"`);
        const led = ledgerByKey.get(key("source", "source_tag", person.contact.externalId, tag.externalId));
        if (!inGroup && inTag && led?.ownerType === "mapping" && led.ownerId === m.id) planTagRemove(tag, person, m, `no longer in "${group?.name}"`);
      }
      if (m.direction === "bidirectional" && identity) {
        const pair = ledgerByKey.get(key(m.provider, "mapping_pair", identity.externalId, m.id));
        if (inTag && !inGroup) {
          if (pair) planTagRemove(tag, person, m, `removed from "${group?.name}"`);
          else wantMember.set(`${m.provider}|${ref}|${groupRef}`, { owner, reason: `tag "${tag.name}"`, personId: person.personId });
        } else if (!inTag && inGroup) {
          if (pair) planMemberRemove(m.provider, identity.externalId, groupRef!, person.personId, `removed from tag "${tag.name}"`);
          else planTagAdd(tag, person, m, `member of "${group?.name}"`);
        } else if (inTag && inGroup && !pair) {
          push({ op: "link_identity", provider: m.provider, personId: person.personId, target: { pairMappingId: m.id, identityId: identity.externalId }, reason: `In sync for "${tag.name}"`, destructive: false, owner, idempotencyKey: key("pair", m.id, identity.externalId) });
        }
      }
    }
  }

  function planTagAdd(tag: SourceTagInput, person: EnginePerson, m: EngineMapping, why: string) {
    if (tag.isSmart) {
      warnings.push(`"${tag.name}" is a smart tag, so ${person.displayName} can't be added to it from ${label(m.provider)}.`);
      return;
    }
    push({ op: "add_tag_member", provider: "source", personId: person.personId, target: { tagId: tag.externalId, contactId: person.contact!.externalId, mappingId: m.id }, reason: `Add to tag "${tag.name}": ${why}`, destructive: false, owner: { type: "mapping", id: m.id }, idempotencyKey: key("tag_add", tag.externalId, person.contact!.externalId) });
  }
  function planTagRemove(tag: SourceTagInput, person: EnginePerson, m: EngineMapping, why: string) {
    if (tag.isSmart) return;
    push({ op: "remove_tag_member", provider: "source", personId: person.personId, target: { tagId: tag.externalId, contactId: person.contact!.externalId, mappingId: m.id }, reason: `Remove from tag "${tag.name}": ${why}`, destructive: true, owner: { type: "mapping", id: m.id }, idempotencyKey: key("tag_remove", tag.externalId, person.contact!.externalId) });
  }
  function planMemberRemove(provider: string, identityId: string, groupId: string, personId: string, why: string) {
    push({ op: "remove_group_member", provider, personId, target: { identityId, groupId }, reason: why, destructive: true, idempotencyKey: key("member_remove", provider, identityId, groupId) });
  }

  // Additions from desired state.
  for (const [k, w] of wantMember) {
    const [provider, identityRef, groupRef] = k.split("|") as [CloudProvider, string, string];
    const g = groupById.get(`${provider}|${groupRef}`);
    if (g?.isDynamic) {
      warnings.push(`"${g.name}" is a dynamic group and was skipped.`);
      continue;
    }
    if (g && g.memberIds.includes(identityRef)) continue;
    push({ op: "add_group_member", provider, personId: w.personId, target: { identityRef, groupRef, groupName: g?.name ?? null }, reason: `${w.reason}: add to ${g?.name ?? "new group"}`, destructive: false, owner: w.owner, idempotencyKey: key("member_add", provider, identityRef, groupRef) });
  }
  for (const [k, w] of wantLicence) {
    const [provider, identityRef, skuId] = k.split("|") as [CloudProvider, string, string];
    const i = input.identities.find((x) => x.provider === provider && x.externalId === identityRef);
    if (i?.licences.includes(skuId)) continue;
    push({ op: "assign_licence", provider, personId: w.personId, target: { identityRef, skuId }, reason: `${w.reason}: assign licence`, destructive: false, owner: w.owner, idempotencyKey: key("licence_add", provider, identityRef, skuId) });
  }
  for (const [k, w] of wantAlias) {
    const [provider, identityRef, addr] = k.split("|") as [CloudProvider, string, string];
    const i = input.identities.find((x) => x.provider === provider && x.externalId === identityRef);
    const own = new Set([i?.username, i?.primaryEmail, ...(i?.aliases ?? [])].filter(Boolean).map((a) => a!.toLowerCase()));
    if (own.has(addr)) continue;
    if (taken.get(provider)?.has(addr)) {
      warnings.push(`Alias ${addr} is already used by another account, so it wasn't added.`);
      continue;
    }
    taken.get(provider)?.add(addr);
    push({ op: "add_alias", provider, personId: w.personId, target: { identityRef, address: addr }, reason: `${w.reason}: add alias ${addr}`, destructive: false, owner: w.owner, idempotencyKey: key("alias_add", provider, identityRef, addr) });
  }

  // Removals: only what the ledger says we own and nobody wants any more.
  for (const e of input.ledger) {
    if (e.ownerType === "manual") continue;
    const person = personFor(e);
    if (scope && (!person || !scope.has(person.personId))) continue;
    if (person && person.status !== "managed") continue; // excluded/unmanaged: leave alone
    const k = `${e.provider}|${e.subjectRef}|${e.targetRef}`;
    if (e.kind === "membership" && !wantMember.has(k)) {
      if (ownerMappingDisabled(e)) continue;
      const g = groupById.get(`${e.provider}|${e.targetRef}`);
      if (g && !g.memberIds.includes(e.subjectRef)) continue;
      planMemberRemove(e.provider, e.subjectRef, e.targetRef, person?.personId ?? "", `No longer needed${g ? ` in ${g.name}` : ""}`);
    } else if (e.kind === "licence" && !wantLicence.has(k)) {
      const i = input.identities.find((x) => x.provider === e.provider && x.externalId === e.subjectRef);
      if (i && !i.licences.includes(e.targetRef)) continue;
      push({ op: "remove_licence", provider: e.provider, personId: person?.personId ?? null, target: { identityId: e.subjectRef, skuId: e.targetRef }, reason: "Licence no longer needed", destructive: true, idempotencyKey: key("licence_remove", e.provider, e.subjectRef, e.targetRef) });
    } else if (e.kind === "alias" && !wantAlias.has(k)) {
      push({ op: "remove_alias", provider: e.provider, personId: person?.personId ?? null, target: { identityId: e.subjectRef, address: e.targetRef }, reason: "Alias no longer needed", destructive: true, idempotencyKey: key("alias_remove", e.provider, e.subjectRef, e.targetRef) });
    }
  }

  function ownerMappingDisabled(e: ManagedEntry): boolean {
    if (e.ownerType !== "mapping") return false;
    const m = input.mappings.find((x) => x.id === e.ownerId);
    // A disabled or "manual" mapping stops managing; it does not remove.
    return !m || !m.enabled || m.direction === "manual";
  }

  function personFor(e: ManagedEntry): EnginePerson | undefined {
    const i = input.identities.find((x) => x.provider === e.provider && x.externalId === e.subjectRef);
    return i?.personId ? personById.get(i.personId) : undefined;
  }

  // ---------------------------------------------------------------------
  // Safety gates (brief section 16.1)
  // ---------------------------------------------------------------------
  let held = false;
  let heldReason: string | null = null;
  if (!input.sourceComplete) {
    const before = changes.length;
    for (let i = changes.length - 1; i >= 0; i--) if (changes[i]!.destructive) changes.splice(i, 1);
    if (changes.length !== before) warnings.push("The source data was incomplete, so no access was removed in this run.");
  }
  const destructivePeople = new Set(changes.filter((c) => c.destructive).map((c) => c.personId ?? c.idempotencyKey));
  const managedAccounts = new Set(input.ledger.filter((e) => e.kind === "account").map((e) => e.subjectRef)).size;
  const threshold = Math.max(1, Math.min(input.settings.massChangeAbsolute, Math.ceil((input.settings.massChangePercent / 100) * Math.max(managedAccounts, eligibleCount))));
  if (input.previousEligibleCount && input.previousEligibleCount >= 10 && eligibleCount < input.previousEligibleCount * 0.5) {
    held = true;
    heldReason = `Eligible people dropped from ${input.previousEligibleCount} to ${eligibleCount}. This may be a data problem, so removals are waiting for approval.`;
  } else if (destructivePeople.size > threshold) {
    held = true;
    heldReason = `${destructivePeople.size} people would lose access (the limit is ${threshold}). Removals are waiting for approval.`;
  }

  const stats = {
    eligible: eligibleCount,
    creates: changes.filter((c) => c.op === "create_user").length,
    updates: changes.filter((c) => !c.destructive && c.op !== "create_user").length,
    destructive: changes.filter((c) => c.destructive).length,
    destructivePeople: destructivePeople.size,
    warnings: warnings.length,
  };
  return { changes, warnings, held, heldReason, stats, eligibility: { markLost, clearLost } };
}

function renderAlias(pattern: string, p: EnginePerson): string | null {
  const [localPattern, domain] = pattern.split("@");
  if (!localPattern || !domain || !p.contact) return null;
  const local = renderPattern(localPattern, p.contact.firstName, p.contact.lastName);
  return local ? `${local}@${domain.toLowerCase()}` : null;
}

function label(p: string): string {
  return p === "m365" ? "Microsoft 365" : p === "google" ? "Google Workspace" : p;
}
