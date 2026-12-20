import { describe, expect, it } from "vitest";
import { matchIdentities } from "./matching";
import type { EngineIdentity, EngineMapping, EnginePerson, EngineRule, EngineSettings, ManagedEntry } from "./model";
import { planChanges, type PlanInput } from "./planner";
import { validateRule } from "./rules";
import { generateUsername } from "./usernames";

const VOL = "10"; // Volunteers tag
const SUP = "20"; // Adult supporters tag

function person(id: string, first: string, last: string, email: string | null, tags: string[] = [], extra: Partial<EnginePerson> = {}): EnginePerson {
  return {
    personId: id,
    status: "managed",
    displayName: `${first} ${last}`,
    contact: { externalId: `c${id}`, firstName: first, lastName: last, email, tagIds: tags, siteIds: [], imageUrl: null, imageUploadedAt: null },
    user: null,
    ...extra,
  };
}
function identity(id: string, username: string, extra: Partial<EngineIdentity> = {}): EngineIdentity {
  return {
    id,
    provider: "m365",
    externalId: `ext-${id}`,
    username,
    primaryEmail: username,
    aliases: [],
    givenName: null,
    surname: null,
    displayName: null,
    accountEnabled: true,
    licences: [],
    orgUnitPath: null,
    employeeId: null,
    personId: null,
    createdByUs: false,
    photoHash: null,
    ...extra,
  };
}
const settings: EngineSettings = {
  attributeAuthority: {},
  massChangePercent: 10,
  massChangeAbsolute: 25,
  offboardingAction: "disable",
  offboardingGraceDays: 0,
  emailWriteBack: true,
  photoSync: true,
};
const volunteerRule: EngineRule = {
  id: "r1",
  name: "Volunteer account provisioning",
  priority: 10,
  enabled: true,
  conditions: { all: [{ type: "tag", tagId: VOL, op: "has" }] },
  actions: [
    { type: "ensure_account", provider: "m365", createIfMissing: true },
    { type: "assign_licence", provider: "m365", skuId: "sku-basic" },
    { type: "add_to_group", provider: "m365", groupId: "g-vol" },
    { type: "write_back_email", provider: "m365" },
  ],
};
function input(over: Partial<PlanInput>): PlanInput {
  return {
    providers: ["m365"],
    settings,
    rules: [volunteerRule],
    mappings: [],
    people: [],
    identities: [],
    groups: [{ provider: "m365", externalId: "g-vol", name: "Volunteers", isDynamic: false, groupType: "security", memberIds: [] }],
    tags: [],
    ledger: [],
    usernamePolicies: [{ provider: "m365", domain: "kidzklub.test", pattern: "{first}.{last}" }],
    sourceComplete: true,
    previousEligibleCount: null,
    now: new Date("2026-12-20T10:00:00Z"),
    ...over,
  };
}
const ops = (r: ReturnType<typeof planChanges>) => r.changes.map((c) => c.op);

describe("identity matching", () => {
  it("links John Smith's existing account through an alias without renaming it (brief 2.2)", () => {
    const john = person("p1", "John", "Smith", "john.smith@org.org");
    const acct = identity("i1", "jsmith@org.org", { primaryEmail: "john.smith@org.org", aliases: ["jsmith@org.org"] });
    const m = matchIdentities("m365", [john], [acct], []);
    expect(m.autoLinks).toEqual([expect.objectContaining({ personId: "p1", identityId: "i1", method: "email" })]);
  });

  it("only suggests when the source has a personal email (never links on name alone)", () => {
    const john = person("p1", "John", "Smith", "johnsmith@gmail.test");
    const acct = identity("i1", "jsmith@org.org", { givenName: "John", surname: "Smith" });
    const m = matchIdentities("m365", [john], [acct], []);
    expect(m.autoLinks).toHaveLength(0);
    expect(m.suggestions[0]).toMatchObject({ personId: "p1", identityId: "i1", confidence: 70 });
  });

  it("never re-links a pair an administrator unlinked", () => {
    const a = person("p1", "Ann", "Lee", "ann@org.org");
    const m = matchIdentities("m365", [a], [identity("i1", "ann@org.org")], [{ personId: "p1", cloudIdentityId: "i1", status: "unlinked", method: "admin" }]);
    expect(m.autoLinks).toHaveLength(0);
  });

  it("treats a shared email as a conflict, not a match", () => {
    const a = person("p1", "Ann", "Lee", "office@org.org");
    const b = person("p2", "Bob", "Lee", "office@org.org");
    const m = matchIdentities("m365", [a, b], [identity("i1", "office@org.org")], []);
    expect(m.autoLinks).toHaveLength(0);
    expect(m.conflicts[0]?.kind).toBe("ambiguous_email");
  });

  it("respects rejected pairs and existing links", () => {
    const a = person("p1", "Ann", "Lee", "ann@org.org");
    const m = matchIdentities("m365", [a], [identity("i1", "ann@org.org")], [{ personId: "p1", cloudIdentityId: "i1", status: "rejected", method: "admin" }]);
    expect(m.autoLinks).toHaveLength(0);
    const m2 = matchIdentities("m365", [a], [identity("i1", "ann@org.org")], [{ personId: "p1", cloudIdentityId: "i1", status: "active", method: "admin" }]);
    expect(m2.autoLinks).toHaveLength(0);
  });

  it("matches on employee id = source contact id", () => {
    const a = person("p1", "Ann", "Lee", null);
    const m = matchIdentities("m365", [a], [identity("i1", "al@org.org", { employeeId: "cp1" })], []);
    expect(m.autoLinks[0]).toMatchObject({ method: "attribute" });
  });

  it("ignores excluded people", () => {
    const a = person("p1", "Ann", "Lee", "ann@org.org", [], { status: "excluded" });
    expect(matchIdentities("m365", [a], [identity("i1", "ann@org.org")], []).autoLinks).toHaveLength(0);
  });
});

describe("usernames", () => {
  it("applies the policy, strips accents and avoids collisions", () => {
    const taken = new Set(["john.smith@kk.test"]);
    expect(generateUsername("{first}.{last}", "KK.test", "John", "Smith", taken)).toBe("john.smith2@kk.test");
    expect(generateUsername("{f}{last}", "kk.test", "Zoë", "O'Brien", taken)).toBe("zobrien@kk.test");
  });
});

describe("planning", () => {
  it("creates accounts for volunteers only, with licence, group and email write-back", () => {
    const vol = person("p1", "Ann", "Lee", "ann@gmail.test", [VOL]);
    const sup = person("p2", "Bob", "Ray", "bob@gmail.test", [SUP]);
    const r = planChanges(input({ people: [vol, sup] }));
    expect(ops(r)).toEqual(["create_user", "write_back_email", "add_group_member", "assign_licence"]);
    const create = r.changes[0]!;
    expect(create.target).toMatchObject({ username: "ann.lee@kidzklub.test", identityRef: "new:m365:p1" });
    expect(r.changes.find((c) => c.op === "write_back_email")!.target).toMatchObject({ email: "ann.lee@kidzklub.test", contactId: "cp1" });
    expect(r.changes.every((c) => c.personId === "p1")).toBe(true);
  });

  it("never renames a linked existing account and doesn't write back its email", () => {
    const vol = person("p1", "John", "Smith", "johnsmith@gmail.test", [VOL]);
    const acct = identity("i1", "jsmith@org.org", { personId: "p1", givenName: "John", surname: "Smith", displayName: "John Smith", licences: ["sku-basic"] });
    const r = planChanges(input({ people: [vol], identities: [acct] }));
    expect(ops(r)).toEqual(["link_identity", "add_group_member"]);
    expect(JSON.stringify(r.changes)).not.toContain("john.smith@");
  });

  it("updates names only where the source owns them", () => {
    const vol = person("p1", "Jon", "Smith", null, [VOL]);
    const acct = identity("i1", "jsmith@org.org", { personId: "p1", givenName: "John", surname: "Smith", displayName: "John Smith", licences: ["sku-basic"] });
    const owned = planChanges(input({ people: [vol], identities: [acct] }));
    expect(owned.changes.find((c) => c.op === "update_user")!.target.patch).toEqual({ givenName: "Jon", displayName: "Jon Smith" });
    const cloudOwned = planChanges(input({ people: [vol], identities: [acct], settings: { ...settings, attributeAuthority: { firstName: "cloud", displayName: "cloud" } } }));
    expect(cloudOwned.changes.find((c) => c.op === "update_user")).toBeUndefined();
  });

  it("offboards a volunteer who lost the tag: removes owned access and disables, never deletes", () => {
    const gone = person("p1", "Ann", "Lee", null, []);
    const acct = identity("i1", "ann.lee@kk.test", { personId: "p1", licences: ["sku-basic"], createdByUs: true });
    const ledger: ManagedEntry[] = [
      { provider: "m365", kind: "account", subjectRef: "ext-i1", targetRef: "account", ownerType: "rule", ownerId: "r1", value: null, lostEligibilityAt: null },
      { provider: "m365", kind: "licence", subjectRef: "ext-i1", targetRef: "sku-basic", ownerType: "rule", ownerId: "r1", value: null, lostEligibilityAt: null },
      { provider: "m365", kind: "membership", subjectRef: "ext-i1", targetRef: "g-vol", ownerType: "rule", ownerId: "r1", value: null, lostEligibilityAt: null },
    ];
    const groups = [{ provider: "m365" as const, externalId: "g-vol", name: "Volunteers", isDynamic: false, groupType: "security", memberIds: ["ext-i1", "ext-manual"] }];
    const r = planChanges(input({ people: [gone], identities: [acct], ledger, groups }));
    expect(ops(r).sort()).toEqual(["disable_user", "remove_group_member", "remove_licence"]);
    expect(r.changes.every((c) => c.destructive)).toBe(true);
    expect(JSON.stringify(r.changes)).not.toContain("ext-manual");
    expect(ops(r)).not.toContain("delete_user");
  });

  it("honours an offboarding grace period", () => {
    const gone = person("p1", "Ann", "Lee", null, []);
    const acct = identity("i1", "a@kk.test", { personId: "p1" });
    const ledger: ManagedEntry[] = [{ provider: "m365", kind: "account", subjectRef: "ext-i1", targetRef: "account", ownerType: "rule", ownerId: "r1", value: null, lostEligibilityAt: null }];
    const r = planChanges(input({ people: [gone], identities: [acct], ledger, settings: { ...settings, offboardingGraceDays: 7 } }));
    expect(r.changes).toHaveLength(0);
    expect(r.eligibility.markLost).toHaveLength(1);
    const later = planChanges(input({ people: [gone], identities: [acct], ledger: [{ ...ledger[0]!, lostEligibilityAt: "2026-12-01T00:00:00Z" }], settings: { ...settings, offboardingGraceDays: 7 } }));
    expect(ops(later)).toEqual(["disable_user"]);
  });

  it("keeps an account an administrator disabled by hand, even while still eligible", () => {
    const vol = person("p1", "Ann", "Lee", null, [VOL]);
    const acct = identity("i1", "ann.lee@kk.test", { personId: "p1", accountEnabled: false, licences: ["sku-basic"] });
    const base: ManagedEntry = { provider: "m365", kind: "account", subjectRef: "ext-i1", targetRef: "account", ownerType: "rule", ownerId: "r1", value: "admin_hold", lostEligibilityAt: null };
    const groups = [{ provider: "m365" as const, externalId: "g-vol", name: "Volunteers", isDynamic: false, groupType: "security", memberIds: ["ext-i1"] }];
    const held = planChanges(input({ people: [vol], identities: [acct], ledger: [base], groups }));
    expect(ops(held)).not.toContain("enable_user");
    expect(held.warnings.join(" ")).toContain("disabled by an administrator");
    const normal = planChanges(input({ people: [vol], identities: [acct], ledger: [{ ...base, value: "disabled" }], groups }));
    expect(ops(normal)).toContain("enable_user");
  });

  it("does not touch accounts StewardSync doesn't manage", () => {
    const p = person("p1", "Ann", "Lee", null, []);
    const r = planChanges(input({ people: [p], identities: [identity("i1", "a@kk.test", { personId: "p1" })] }));
    expect(r.changes).toHaveLength(0);
  });

  it("holds mass removals for approval", () => {
    const people: EnginePerson[] = [];
    const identities: EngineIdentity[] = [];
    const ledger: ManagedEntry[] = [];
    for (let i = 0; i < 30; i++) {
      people.push(person(`p${i}`, "A", `N${i}`, null, i < 20 ? [] : [VOL]));
      identities.push(identity(`i${i}`, `a${i}@kk.test`, { personId: `p${i}`, licences: ["sku-basic"] }));
      ledger.push({ provider: "m365", kind: "account", subjectRef: `ext-i${i}`, targetRef: "account", ownerType: "rule", ownerId: "r1", value: null, lostEligibilityAt: null });
    }
    const r = planChanges(input({ people, identities, ledger }));
    expect(r.held).toBe(true);
    expect(r.heldReason).toMatch(/20 people would lose access/);
  });

  it("drops removals when the source data is incomplete", () => {
    const gone = person("p1", "Ann", "Lee", null, []);
    const ledger: ManagedEntry[] = [{ provider: "m365", kind: "account", subjectRef: "ext-i1", targetRef: "account", ownerType: "rule", ownerId: "r1", value: null, lostEligibilityAt: null }];
    const r = planChanges(input({ people: [gone], identities: [identity("i1", "a@kk.test", { personId: "p1" })], ledger, sourceComplete: false }));
    expect(r.changes).toHaveLength(0);
    expect(r.warnings.join()).toMatch(/incomplete/);
  });

  it("holds removals when eligible people suddenly collapse", () => {
    const r = planChanges(input({ people: [person("p1", "A", "B", null, [VOL])], previousEligibleCount: 40 }));
    expect(r.held).toBe(true);
  });

  it("leaves excluded people completely alone", () => {
    const p = person("p1", "Ann", "Lee", null, [VOL], { status: "excluded" });
    expect(planChanges(input({ people: [p] })).changes).toHaveLength(0);
  });

  it("syncs tag membership to a group, skips dynamic groups, and only removes what it added", () => {
    const mapping: EngineMapping = { id: "m1", sourceTagExternalId: SUP, provider: "m365", cloudGroupExternalId: "g-sup", direction: "source_to_cloud", createMissing: false, groupName: null, groupType: null, enabled: true };
    const inTag = person("p1", "A", "One", null, [SUP]);
    const leftTag = person("p2", "B", "Two", null, []);
    const ids = [identity("i1", "a@kk.test", { personId: "p1" }), identity("i2", "b@kk.test", { personId: "p2" }), identity("i3", "c@kk.test", { personId: null })];
    const groups = [{ provider: "m365" as const, externalId: "g-sup", name: "Supporters", isDynamic: false, groupType: "security", memberIds: ["ext-i2", "ext-i3"] }];
    const ledger: ManagedEntry[] = [{ provider: "m365", kind: "membership", subjectRef: "ext-i2", targetRef: "g-sup", ownerType: "mapping", ownerId: "m1", value: null, lostEligibilityAt: null }];
    const tags = [{ externalId: SUP, name: "Supporters", isSmart: false, memberContactIds: ["cp1"] }];
    const r = planChanges(input({ rules: [], mappings: [mapping], people: [inTag, leftTag], identities: ids, groups, ledger, tags }));
    expect(r.changes.map((c) => `${c.op}:${(c.target.identityRef ?? c.target.identityId) as string}`).sort()).toEqual(["add_group_member:ext-i1", "remove_group_member:ext-i2"]);

    const dyn = planChanges(input({ rules: [], mappings: [mapping], people: [inTag], identities: ids, groups: [{ ...groups[0]!, isDynamic: true }], tags }));
    expect(dyn.changes).toHaveLength(0);
    expect(dyn.warnings.join()).toMatch(/dynamic/);
  });

  it("a legacy two-way mapping acts one way: the source tag wins", () => {
    const mapping: EngineMapping = { id: "m2", sourceTagExternalId: "30", provider: "m365", cloudGroupExternalId: "g-lead", direction: "bidirectional", createMissing: false, groupName: null, groupType: null, enabled: true };
    const p1 = person("p1", "A", "One", null, ["30"]); // in tag, not in group, never synced -> add to group
    const p2 = person("p2", "B", "Two", null, []); // in group, not in tag, never synced -> add to tag
    const p3 = person("p3", "C", "Three", null, []); // synced pair, removed from tag -> remove from group
    const ids = ["1", "2", "3"].map((n) => identity(`i${n}`, `${n}@kk.test`, { personId: `p${n}` }));
    const groups = [{ provider: "m365" as const, externalId: "g-lead", name: "Leadership", isDynamic: false, groupType: "security", memberIds: ["ext-i2", "ext-i3"] }];
    const tags = [{ externalId: "30", name: "Leadership", isSmart: false, memberContactIds: ["cp1"] }];
    const ledger: ManagedEntry[] = [{ provider: "m365", kind: "mapping_pair", subjectRef: "ext-i3", targetRef: "m2", ownerType: "mapping", ownerId: "m2", value: null, lostEligibilityAt: null }];
    const r = planChanges(input({ rules: [], mappings: [mapping], people: [p1, p2, p3], identities: ids, groups, tags, ledger }));
    // p1 is added to the group; nothing is ever written back to the tag.
    expect(r.changes.map((c) => `${c.op}:${c.personId}`).sort()).toEqual(["add_group_member:p1"]);
    expect(r.changes.some((c) => c.provider === "source")).toBe(false);
  });

  it("validates rules", () => {
    expect(validateRule({ name: "x", conditions: { all: [] }, actions: [] })).toHaveLength(3);
    expect(validateRule(volunteerRule)).toEqual([]);
  });
});
