import type { TenantTx } from "@stewardsync/db";
import type { EngineIdentity, EngineMapping, EnginePerson, EngineRule, EngineSettings, ManagedEntry, PlanInput } from "@stewardsync/engine";
import type { CloudProvider } from "@stewardsync/integrations";

export async function loadSettings(tx: TenantTx, organisationId: string): Promise<EngineSettings> {
  const s =
    (await tx.organisationSettings.findUnique({ where: { organisationId } })) ??
    (await tx.organisationSettings.create({ data: { organisationId } }));
  return {
    attributeAuthority: (s.attributeAuthority ?? {}) as EngineSettings["attributeAuthority"],
    massChangePercent: s.massChangePercent,
    massChangeAbsolute: s.massChangeAbsolute,
    offboardingAction: s.offboardingAction === "remove_access" ? "remove_access" : "disable",
    offboardingGraceDays: s.offboardingGraceDays,
    emailWriteBack: s.emailWriteBack,
    photoSync: s.photoSync,
  };
}

export async function loadPeople(tx: TenantTx): Promise<EnginePerson[]> {
  const people = await tx.person.findMany({ include: { sourceRecords: true } });
  return people.map((p) => {
    const contact = p.sourceRecords.find((r) => r.recordType === "contact" && !r.missingSince);
    const user = p.sourceRecords.find((r) => r.recordType === "user" && !r.missingSince);
    return {
      personId: p.id,
      status: p.status,
      displayName: p.displayName,
      contact: contact
        ? {
            externalId: contact.externalId,
            firstName: contact.firstName,
            lastName: contact.lastName,
            email: contact.email,
            tagIds: contact.tagIds,
            siteIds: contact.siteIds,
            imageUrl: contact.imageUrl,
            imageUploadedAt: contact.imageUploadedAt?.toISOString() ?? null,
          }
        : null,
      user: user ? { externalId: user.externalId, hasIcalFeed: Boolean(user.icalUrlEnc) } : null,
    };
  });
}

export async function loadIdentities(tx: TenantTx, provider?: CloudProvider): Promise<EngineIdentity[]> {
  const rows = await tx.cloudIdentity.findMany({ where: provider ? { provider } : {} });
  return rows.map((i) => ({
    id: i.id,
    provider: i.provider,
    externalId: i.externalId,
    username: i.username,
    primaryEmail: i.primaryEmail,
    aliases: i.aliases,
    givenName: i.givenName,
    surname: i.surname,
    displayName: i.displayName,
    accountEnabled: i.accountEnabled,
    licences: i.licences,
    orgUnitPath: i.orgUnitPath,
    employeeId: null,
    personId: i.personId,
    createdByUs: i.createdByUs,
    photoHash: i.photoHash,
    missingSince: i.missingSince?.toISOString() ?? null,
  }));
}

export async function loadPlanInput(
  tx: TenantTx,
  organisationId: string,
  providers: CloudProvider[],
  opts: { sourceComplete: boolean; onlyPersonIds?: string[] },
): Promise<PlanInput> {
  const [settings, people, identities, rules, mappings, groups, tags, ledger, policies, lastRun] = await Promise.all([
    loadSettings(tx, organisationId),
    loadPeople(tx),
    loadIdentities(tx),
    tx.rule.findMany({ where: { enabled: true } }),
    tx.tagGroupMapping.findMany(),
    tx.cloudGroup.findMany(),
    tx.sourceTag.findMany(),
    tx.managedResource.findMany(),
    tx.usernamePolicy.findMany({ where: { isDefault: true } }),
    tx.syncRun.findFirst({ where: { kind: "sync", dryRun: false, status: { in: ["completed", "partial"] } }, orderBy: { createdAt: "desc" } }),
  ]);
  const clouds = await tx.cloudConnection.findMany();
  const providerOf = new Map(clouds.map((c) => [c.id, c.kind]));
  return {
    providers,
    settings,
    rules: rules.map<EngineRule>((r) => ({ id: r.id, name: r.name, priority: r.priority, enabled: r.enabled, conditions: r.conditions as EngineRule["conditions"], actions: r.actions as EngineRule["actions"] })),
    mappings: mappings.map<EngineMapping>((m) => ({
      id: m.id,
      sourceTagExternalId: m.sourceTagExternalId,
      provider: m.provider,
      cloudGroupExternalId: m.cloudGroupExternalId,
      direction: m.direction,
      createMissing: m.createMissing,
      groupName: m.groupName,
      groupType: m.groupType,
      enabled: m.enabled,
    })),
    people,
    identities,
    groups: groups.map((g) => ({ provider: g.provider, externalId: g.externalId, name: g.name, isDynamic: g.isDynamic, groupType: g.groupType, memberIds: g.memberIds })),
    tags: tags.map((t) => ({ externalId: t.externalId, name: t.name, isSmart: t.isSmart, memberContactIds: t.memberIds })),
    ledger: ledger.map<ManagedEntry>((e) => ({
      provider: e.provider,
      kind: e.kind,
      subjectRef: e.subjectRef,
      targetRef: e.targetRef,
      ownerType: e.ownerType,
      ownerId: e.ownerId,
      value: e.value,
      lostEligibilityAt: e.lostEligibilityAt?.toISOString() ?? null,
    })),
    usernamePolicies: policies
      .map((p) => ({ provider: providerOf.get(p.cloudConnectionId)!, domain: p.domain, pattern: p.pattern }))
      .filter((p) => p.provider),
    sourceComplete: opts.sourceComplete,
    previousEligibleCount: ((lastRun?.stats as Record<string, number> | null)?.eligible as number | undefined) ?? null,
    now: new Date(),
    ...(opts.onlyPersonIds ? { onlyPersonIds: opts.onlyPersonIds } : {}),
  };
}
