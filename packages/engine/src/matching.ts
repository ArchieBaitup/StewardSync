import type { CloudProvider } from "@stewardsync/integrations";
import type { EngineIdentity, EngineLink, EnginePerson } from "./model";

export interface MatchResult {
  autoLinks: { personId: string; identityId: string; method: "email" | "alias" | "attribute"; reason: string }[];
  suggestions: { personId: string; identityId: string; confidence: number; reason: string }[];
  conflicts: { kind: "identity_claimed_twice" | "person_has_two_accounts" | "ambiguous_email"; personIds: string[]; identityIds: string[]; detail: string }[];
}

const norm = (s: string | null | undefined) =>
  (s ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");

/**
 * Identity matching for one provider (ARCHITECTURE.md section 4). Produces
 * links and suggestions only; it never changes an account.
 *
 * Precedence: existing active links > admin rejections > unique exact email /
 * alias > unique employeeId = source contact id > name-based suggestions
 * (never automatic).
 */
export function matchIdentities(
  provider: CloudProvider,
  people: EnginePerson[],
  identities: EngineIdentity[],
  links: EngineLink[],
): MatchResult {
  const result: MatchResult = { autoLinks: [], suggestions: [], conflicts: [] };
  const ids = identities.filter((i) => i.provider === provider);
  const idById = new Map(ids.map((i) => [i.id, i]));
  const active = links.filter((l) => l.status === "active" && idById.has(l.cloudIdentityId));
  const rejected = new Set(links.filter((l) => l.status === "rejected" || l.status === "unlinked").map((l) => `${l.personId}|${l.cloudIdentityId}`));
  const suggestedAlready = new Set(links.filter((l) => l.status === "suggested").map((l) => `${l.personId}|${l.cloudIdentityId}`));

  // Conflicts in existing links.
  const byIdentity = new Map<string, string[]>();
  const byPerson = new Map<string, string[]>();
  for (const l of active) {
    byIdentity.set(l.cloudIdentityId, [...(byIdentity.get(l.cloudIdentityId) ?? []), l.personId]);
    byPerson.set(l.personId, [...(byPerson.get(l.personId) ?? []), l.cloudIdentityId]);
  }
  for (const [identityId, personIds] of byIdentity) {
    if (personIds.length > 1) result.conflicts.push({ kind: "identity_claimed_twice", personIds, identityIds: [identityId], detail: `${idById.get(identityId)?.username} is linked to ${personIds.length} people` });
  }
  for (const [personId, identityIds] of byPerson) {
    if (identityIds.length > 1) result.conflicts.push({ kind: "person_has_two_accounts", personIds: [personId], identityIds, detail: `Linked to ${identityIds.length} accounts in the same provider` });
  }

  const linkedPeople = new Set(byPerson.keys());
  const linkedIdentities = new Set(byIdentity.keys());
  const candidates = people.filter((p) => p.status !== "excluded" && p.contact && !linkedPeople.has(p.personId));
  const freeIds = ids.filter((i) => !linkedIdentities.has(i.id));

  // Address index over free identities.
  const addrIndex = new Map<string, { identity: EngineIdentity; via: "email" | "alias" }[]>();
  for (const i of freeIds) {
    const add = (a: string | null | undefined, via: "email" | "alias") => {
      if (!a) return;
      const k = a.toLowerCase();
      const list = addrIndex.get(k) ?? [];
      if (!list.some((x) => x.identity.id === i.id)) list.push({ identity: i, via });
      addrIndex.set(k, list);
    };
    add(i.username, "email");
    add(i.primaryEmail, "email");
    for (const a of i.aliases) add(a, "alias");
  }

  // Exact email: must be unique on both sides.
  const emailOwners = new Map<string, string[]>();
  for (const p of candidates) {
    const e = p.contact!.email?.toLowerCase();
    if (e) emailOwners.set(e, [...(emailOwners.get(e) ?? []), p.personId]);
  }
  const claimed = new Set<string>();
  const matchedPeople = new Set<string>();
  for (const p of candidates) {
    const e = p.contact!.email?.toLowerCase();
    if (!e) continue;
    const hits = (addrIndex.get(e) ?? []).filter((h) => !rejected.has(`${p.personId}|${h.identity.id}`));
    if (hits.length === 0) continue;
    const owners = emailOwners.get(e)!;
    if (hits.length > 1 || owners.length > 1) {
      result.conflicts.push({ kind: "ambiguous_email", personIds: owners, identityIds: hits.map((h) => h.identity.id), detail: `${e} matches more than one record` });
      continue;
    }
    const h = hits[0]!;
    if (claimed.has(h.identity.id)) continue;
    claimed.add(h.identity.id);
    matchedPeople.add(p.personId);
    result.autoLinks.push({ personId: p.personId, identityId: h.identity.id, method: h.via, reason: `Source email ${e} is ${h.via === "alias" ? "an alias of" : "the address of"} ${h.identity.username}` });
  }

  // Stable attribute: employeeId holds the source contact id.
  const byEmployeeId = new Map<string, EngineIdentity[]>();
  for (const i of freeIds) if (i.employeeId && !claimed.has(i.id)) byEmployeeId.set(i.employeeId, [...(byEmployeeId.get(i.employeeId) ?? []), i]);
  for (const p of candidates) {
    if (matchedPeople.has(p.personId)) continue;
    const hits = (byEmployeeId.get(p.contact!.externalId) ?? []).filter((i) => !rejected.has(`${p.personId}|${i.id}`));
    if (hits.length !== 1) continue;
    claimed.add(hits[0]!.id);
    matchedPeople.add(p.personId);
    result.autoLinks.push({ personId: p.personId, identityId: hits[0]!.id, method: "attribute", reason: `Employee ID ${p.contact!.externalId} matches the source contact` });
  }

  // Suggestions from names: never automatic.
  for (const p of candidates) {
    if (matchedPeople.has(p.personId)) continue;
    const first = norm(p.contact!.firstName);
    const last = norm(p.contact!.lastName);
    if (!first || !last) continue;
    for (const i of freeIds) {
      if (claimed.has(i.id) || rejected.has(`${p.personId}|${i.id}`) || suggestedAlready.has(`${p.personId}|${i.id}`)) continue;
      const local = norm(i.username.split("@")[0]);
      let confidence = 0;
      let why = "";
      if (norm(i.givenName) === first && norm(i.surname) === last) {
        confidence = 70;
        why = "same first and last name";
      } else if (local === first + last || local === first[0] + last || local === last + first[0]) {
        confidence = 50;
        why = `username ${i.username} follows the person's name`;
      } else if (norm(i.surname) === last && norm(i.givenName)[0] === first[0]) {
        confidence = 40;
        why = "same surname and first initial";
      }
      if (confidence > 0) result.suggestions.push({ personId: p.personId, identityId: i.id, confidence, reason: `Suggested: ${why}` });
    }
  }
  return result;
}
