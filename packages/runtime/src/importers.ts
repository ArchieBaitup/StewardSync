import type { KeyRing } from "@stewardsync/core";
import type { TenantTx } from "@stewardsync/db";
import { matchIdentities } from "@stewardsync/engine";
import type { CloudProvider, CloudSnapshot, SourceSnapshot } from "@stewardsync/integrations";
import { loadIdentities, loadPeople } from "./load";

/**
 * Store the minimum needed from the source (brief 23.2). Children are never
 * imported: the connector only reads the Address Book and Users.
 */
export async function importSource(tx: TenantTx, organisationId: string, snap: SourceSnapshot, keyRing: KeyRing, dataKeyEnc: string) {
  const now = snap.fetchedAt;
  const tagsByContact = new Map<string, string[]>();
  for (const t of snap.tags) for (const c of t.memberContactIds) tagsByContact.set(c, [...(tagsByContact.get(c) ?? []), t.externalId]);

  const existing = await tx.sourceRecord.findMany({ where: { recordType: { in: ["contact", "user"] } } });
  const byKey = new Map(existing.map((r) => [`${r.recordType}:${r.externalId}`, r]));
  let created = 0;
  const personOfContact = new Map<string, string>();

  for (const c of snap.contacts) {
    const prev = byKey.get(`contact:${c.externalId}`);
    const displayName = `${c.firstName} ${c.lastName}`.trim() || `Contact ${c.externalId}`;
    let personId = prev?.personId ?? null;
    if (!personId) {
      personId = (await tx.person.create({ data: { organisationId, displayName } })).id;
      created++;
    } else if (prev && (prev.firstName !== c.firstName || prev.lastName !== c.lastName)) {
      await tx.person.update({ where: { id: personId }, data: { displayName } });
    }
    personOfContact.set(c.externalId, personId);
    const data = {
      firstName: c.firstName,
      lastName: c.lastName,
      email: c.email?.toLowerCase() ?? null,
      mobile: c.mobile,
      tagIds: tagsByContact.get(c.externalId) ?? [],
      siteIds: c.siteIds,
      status: c.status,
      imageUrl: c.imageUrl,
      imageUploadedAt: c.imageUploadedAt,
      modifiedAt: c.modifiedAt,
      seenAt: now,
      missingSince: null,
      personId,
    };
    if (prev) await tx.sourceRecord.update({ where: { id: prev.id }, data });
    else await tx.sourceRecord.create({ data: { organisationId, recordType: "contact", externalId: c.externalId, ...data } });
  }

  for (const u of snap.users) {
    const prev = byKey.get(`user:${u.externalId}`);
    const personId = u.contactExternalId ? (personOfContact.get(u.contactExternalId) ?? null) : null;
    const data = {
      firstName: u.name,
      lastName: "",
      email: u.email?.toLowerCase() ?? null,
      contactExternalId: u.contactExternalId,
      userType: u.userType,
      status: u.status,
      icalUrlEnc: u.icalUrl ? keyRing.encrypt(organisationId, dataKeyEnc, u.icalUrl) : null,
      seenAt: now,
      missingSince: null,
      personId,
    };
    if (prev) await tx.sourceRecord.update({ where: { id: prev.id }, data });
    else await tx.sourceRecord.create({ data: { organisationId, recordType: "user", externalId: u.externalId, ...data } });
  }

  let missing = 0;
  if (snap.complete) {
    const r = await tx.sourceRecord.updateMany({ where: { seenAt: { lt: now }, missingSince: null }, data: { missingSince: now } });
    missing = r.count;
  }

  for (const t of snap.tags) {
    await tx.sourceTag.upsert({
      where: { organisationId_externalId: { organisationId, externalId: t.externalId } },
      create: { organisationId, externalId: t.externalId, name: t.name, isSmart: t.isSmart, memberIds: t.memberContactIds, seenAt: now },
      update: { name: t.name, isSmart: t.isSmart, memberIds: t.memberContactIds, seenAt: now },
    });
  }
  if (snap.complete) await tx.sourceTag.deleteMany({ where: { seenAt: { lt: now } } });

  return { contacts: snap.contacts.length, users: snap.users.length, tags: snap.tags.length, newPeople: created, missing };
}

export async function importCloud(tx: TenantTx, organisationId: string, snap: CloudSnapshot) {
  const now = snap.fetchedAt;
  const provider = snap.provider;
  const groupsOf = new Map<string, string[]>();
  for (const g of snap.groups) for (const m of g.memberIds) groupsOf.set(m, [...(groupsOf.get(m) ?? []), g.externalId]);
  for (const u of snap.users) {
    const data = {
      username: u.username,
      primaryEmail: u.primaryEmail?.toLowerCase() ?? null,
      aliases: u.aliases.map((a) => a.toLowerCase()),
      givenName: u.givenName,
      surname: u.surname,
      displayName: u.displayName,
      accountEnabled: u.accountEnabled,
      licences: u.licences,
      groupIds: groupsOf.get(u.externalId) ?? [],
      orgUnitPath: u.orgUnitPath,
      seenAt: now,
      missingSince: null,
    };
    await tx.cloudIdentity.upsert({
      where: { organisationId_provider_externalId: { organisationId, provider, externalId: u.externalId } },
      create: { organisationId, provider, externalId: u.externalId, ...data },
      update: data,
    });
  }
  if (snap.complete) await tx.cloudIdentity.updateMany({ where: { provider, seenAt: { lt: now }, missingSince: null }, data: { missingSince: now } });
  for (const g of snap.groups) {
    const data = { name: g.name, email: g.email, groupType: g.groupType, isDynamic: g.isDynamic, memberIds: g.memberIds, seenAt: now };
    await tx.cloudGroup.upsert({
      where: { organisationId_provider_externalId: { organisationId, provider, externalId: g.externalId } },
      create: { organisationId, provider, externalId: g.externalId, ...data },
      update: data,
    });
  }
  if (snap.complete) await tx.cloudGroup.deleteMany({ where: { provider, seenAt: { lt: now } } });
  return { users: snap.users.length, groups: snap.groups.length };
}

/** Apply automatic matches and store suggestions/conflicts for review. */
export async function applyMatching(tx: TenantTx, organisationId: string, provider: CloudProvider) {
  const people = await loadPeople(tx);
  const identities = await loadIdentities(tx, provider);
  const links = await tx.identityLink.findMany({ where: { cloudIdentityId: { in: identities.map((i) => i.id) } } });
  // Identities already linked through person_id count as active links.
  const effective = [
    ...links.map((l) => ({ personId: l.personId, cloudIdentityId: l.cloudIdentityId, status: l.status, method: l.method })),
    ...identities.filter((i) => i.personId && !links.some((l) => l.cloudIdentityId === i.id && l.status === "active")).map((i) => ({ personId: i.personId!, cloudIdentityId: i.id, status: "active" as const, method: "saved" })),
  ];
  const result = matchIdentities(provider, people, identities, effective);
  for (const a of result.autoLinks) {
    await tx.identityLink.upsert({
      where: { organisationId_personId_cloudIdentityId: { organisationId, personId: a.personId, cloudIdentityId: a.identityId } },
      create: { organisationId, personId: a.personId, cloudIdentityId: a.identityId, method: a.method, status: "active", confidence: 100, reason: a.reason, decidedBy: "system", decidedAt: new Date() },
      update: { status: "active", method: a.method, reason: a.reason, decidedBy: "system", decidedAt: new Date() },
    });
    await tx.cloudIdentity.update({ where: { id: a.identityId }, data: { personId: a.personId } });
  }
  for (const s of result.suggestions) {
    await tx.identityLink.upsert({
      where: { organisationId_personId_cloudIdentityId: { organisationId, personId: s.personId, cloudIdentityId: s.identityId } },
      create: { organisationId, personId: s.personId, cloudIdentityId: s.identityId, method: "suggested", status: "suggested", confidence: s.confidence, reason: s.reason },
      update: {},
    });
  }
  return { autoLinked: result.autoLinks.length, suggestions: result.suggestions.length, conflicts: result.conflicts };
}
