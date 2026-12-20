import type { Condition, EnginePerson, EngineRule } from "./model";

export function conditionHolds(c: Condition, p: EnginePerson): boolean {
  const contact = p.contact;
  switch (c.type) {
    case "tag": {
      const has = contact?.tagIds.includes(c.tagId) ?? false;
      return c.op === "has" ? has : !has;
    }
    case "has_login_user":
      return p.user !== null;
    case "attribute": {
      if (!contact) return c.op === "absent";
      const raw = c.field === "siteId" ? contact.siteIds : [String(contact[c.field] ?? "")];
      const values = raw.map((v) => v.toLowerCase()).filter((v) => v !== "");
      const needle = (c.value ?? "").toLowerCase();
      switch (c.op) {
        case "present":
          return values.length > 0;
        case "absent":
          return values.length === 0;
        case "equals":
          return values.includes(needle);
        case "contains":
          return values.some((v) => v.includes(needle));
        case "ends_with":
          return values.some((v) => v.endsWith(needle));
      }
    }
  }
}

/** A rule applies when all `all` hold, at least one `any` holds (if given), and no `none` holds. */
export function ruleApplies(rule: EngineRule, p: EnginePerson): boolean {
  if (!rule.enabled || p.status !== "managed" || !p.contact) return false;
  const { all = [], any = [], none = [] } = rule.conditions;
  if (all.length === 0 && any.length === 0) return false; // a rule must say who it is for
  if (!all.every((c) => conditionHolds(c, p))) return false;
  if (any.length > 0 && !any.some((c) => conditionHolds(c, p))) return false;
  if (none.some((c) => conditionHolds(c, p))) return false;
  return true;
}

export function applicableRules(rules: EngineRule[], p: EnginePerson): EngineRule[] {
  return rules.filter((r) => ruleApplies(r, p)).sort((a, b) => a.priority - b.priority || a.name.localeCompare(b.name));
}

export function validateRule(rule: { name: string; conditions: unknown; actions: unknown }): string[] {
  const errors: string[] = [];
  if (!rule.name || rule.name.trim().length < 2) errors.push("Give the rule a name.");
  const conds = rule.conditions as Record<string, unknown> | null;
  if (!conds || typeof conds !== "object") errors.push("Conditions are missing.");
  else {
    const all = (conds.all as unknown[]) ?? [];
    const any = (conds.any as unknown[]) ?? [];
    if (all.length + any.length === 0) errors.push("Add at least one condition saying who the rule is for.");
    for (const c of [...all, ...any, ...((conds.none as unknown[]) ?? [])]) {
      const t = (c as { type?: string })?.type;
      if (!["tag", "attribute", "has_login_user"].includes(String(t))) errors.push(`Unknown condition type ${String(t)}.`);
      if (t === "tag" && !(c as { tagId?: string }).tagId) errors.push("A tag condition needs a tag.");
    }
  }
  const actions = rule.actions as { type?: string }[];
  if (!Array.isArray(actions) || actions.length === 0) errors.push("Add at least one action.");
  return errors;
}
