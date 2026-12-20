"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { X } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Alert, Empty, Loading } from "@/components/ui/feedback";
import { Checkbox, Field, Input, Select } from "@/components/ui/form";
import { api } from "@/lib/api";
import { providerName } from "@/lib/format";
import { useAction, useApi } from "@/lib/hooks";
import { useOrg } from "@/lib/session";

type Provider = "m365" | "google";
type TagCond = { type: "tag"; tagId: string; op: "has" | "lacks" };
type Condition = TagCond | { type: "attribute"; field: "email" | "firstName" | "lastName" | "siteId"; op: "equals" | "contains" | "ends_with" | "present" | "absent"; value?: string } | { type: "has_login_user" };
type Action =
  | { type: "ensure_account"; provider: Provider; createIfMissing: boolean; orgUnitPath?: string; requireApproval?: boolean }
  | { type: "assign_licence"; provider: Provider; skuId: string }
  | { type: "add_to_group"; provider: Provider; groupId: string }
  | { type: "add_alias"; provider: Provider; pattern: string }
  | { type: "sync_photo"; provider: Provider }
  | { type: "sync_calendar"; provider: Provider }
  | { type: "write_back_email"; provider: Provider }
  | { type: "provision_onedrive" };
interface Rule { id?: string; name: string; description?: string | null; priority: number; enabled: boolean; conditions: { all?: Condition[]; none?: Condition[] }; actions: Action[] }
interface Tag { externalId: string; name: string; isSmart?: boolean }
interface Group { provider: string; externalId: string; name: string; isDynamic: boolean }
interface Sku { skuId: string; name: string; total: number | null; consumed: number | null }

const FIELD_LABEL: Record<string, string> = { email: "email", firstName: "first name", lastName: "last name", siteId: "site" };
const OP_LABEL: Record<string, string> = { equals: "is", contains: "contains", ends_with: "ends with", present: "is set", absent: "is empty" };

function list(items: string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

function condText(c: Condition, tags: Map<string, string>): string {
  if (c.type === "tag") return `${c.op === "has" ? "tagged" : "not tagged"} “${tags.get(c.tagId) ?? "unknown tag"}”`;
  if (c.type === "has_login_user") return "with a login";
  return `whose ${FIELD_LABEL[c.field]} ${OP_LABEL[c.op]}${c.value ? ` “${c.value}”` : ""}`;
}

/** One plain sentence: "People tagged “Volunteers” get a Microsoft 365 account and the “Volunteers” group." */
function sentence(r: Rule, tags: Map<string, string>, groups: Map<string, string>, skus: Map<string, string>): { who: string; gets: string } {
  const all = r.conditions.all ?? [];
  const none = r.conditions.none ?? [];
  const who = all.length ? `People ${list(all.map((c) => condText(c, tags)))}` : "Nobody yet";
  const except = none.length ? `, except anyone ${list(none.map((c) => condText(c, tags)))}` : "";
  const out: string[] = [];
  for (const p of ["m365", "google"] as Provider[]) {
    const acts = r.actions.filter((a) => "provider" in a && a.provider === p);
    if (!acts.length) continue;
    const bits: string[] = [];
    const acct = acts.find((a) => a.type === "ensure_account");
    if (acct) bits.push(`a ${providerName(p)} account${acct.createIfMissing ? "" : " (existing accounts only)"}`);
    const gs = acts.filter((a) => a.type === "add_to_group").map((a) => `“${groups.get((a as { groupId: string }).groupId) ?? "a group"}”`);
    if (gs.length) bits.push(`${gs.length === 1 ? "the group" : "the groups"} ${list(gs)}`);
    const ls = acts.filter((a) => a.type === "assign_licence").map((a) => skus.get((a as { skuId: string }).skuId) ?? "a licence");
    if (ls.length) bits.push(list(ls));
    if (acts.some((a) => a.type === "sync_photo")) bits.push("their photo");
    if (acts.some((a) => a.type === "sync_calendar")) bits.push("their rota in their calendar");
    if (acts.some((a) => a.type === "add_alias")) bits.push("an email alias");
    if (!bits.length) continue;
    out.push(list(bits));
  }
  if (r.actions.some((a) => a.type === "provision_onedrive")) out.push("OneDrive set up in advance");
  return { who: `${who}${except}`, gets: out.length ? list(out) : "nothing yet" };
}

export default function Rules() {
  const { org, can } = useOrg();
  const rules = useApi<(Rule & { id: string; version: number })[]>(`/orgs/${org.id}/rules`);
  const tags = useApi<Tag[]>(`/orgs/${org.id}/tags`);
  const groups = useApi<Group[]>(`/orgs/${org.id}/groups`);
  const [editing, setEditing] = useState<Rule | null>(null);
  const tagNames = new Map((tags.data ?? []).map((t) => [t.externalId, t.name]));
  const groupNames = new Map((groups.data ?? []).map((g) => [g.externalId, g.name]));
  const toggle = useAction(async (r: Rule & { id: string }) => {
    await api(`/orgs/${org.id}/rules/${r.id}`, { method: "PATCH", body: { enabled: !r.enabled } });
    rules.reload();
  });
  const manage = can("rules.manage");
  if (editing) return <RuleEditor initial={editing} onClose={() => { setEditing(null); rules.reload(); }} />;
  const blank: Rule = { name: "", priority: 100, enabled: true, conditions: { all: [] }, actions: [] };
  return (
    <>
      <PageHeader
        title="Automation rules"
        description="Each rule is one sentence: who it's for, and what they get. When someone stops matching, StewardSync takes back only what its rules gave and disables the account. Nothing is ever deleted."
        actions={manage ? <Button variant="primary" onClick={() => setEditing(blank)}>New rule</Button> : null}
      />
      {toggle.error ? <Alert>{toggle.error}</Alert> : null}
      {rules.loading && !rules.data ? <Loading /> : null}
      {rules.data?.length === 0 ? (
        <Card>
          <Empty title="No rules yet">Most organisations start with one rule: people with a “Volunteers” tag get an account and the volunteers group.</Empty>
          {manage ? <div className="flex justify-center pb-6"><Button variant="primary" onClick={() => setEditing(blank)}>Create your first rule</Button></div> : null}
        </Card>
      ) : null}
      {rules.data?.length ? (
        <Card>
          <ul className="divide-y divide-line">
            {rules.data.map((r) => {
              const s = sentence(r, tagNames, groupNames, new Map());
              return (
                <li key={r.id} className={`flex items-start gap-4 px-6 py-4 ${r.enabled ? "" : "opacity-60"}`}>
                  <Switch checked={r.enabled} disabled={!manage || toggle.pending} label={r.enabled ? `Pause ${r.name}` : `Resume ${r.name}`} onChange={() => toggle.run(r)} />
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">{r.name} {r.enabled ? null : <Badge>Paused</Badge>}</p>
                    <p className="mt-0.5 text-sm text-muted">{s.who} <span className="text-ink">get</span> {s.gets}.</p>
                  </div>
                  {manage ? <Button size="sm" onClick={() => setEditing(r)}>Edit</Button> : null}
                </li>
              );
            })}
          </ul>
        </Card>
      ) : null}
    </>
  );
}

function Switch({ checked, disabled, label, onChange }: { checked: boolean; disabled?: boolean; label: string; onChange: () => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={onChange}
      className={`relative mt-0.5 inline-flex h-6 w-10 shrink-0 items-center rounded-full transition-colors disabled:cursor-not-allowed ${checked ? "bg-brand" : "bg-line"}`}
    >
      <span className={`inline-block size-5 rounded-full bg-surface shadow-card transition-transform ${checked ? "translate-x-[18px]" : "translate-x-0.5"}`} />
    </button>
  );
}

/** Selected items as removable chips, plus a picker to add more. */
function Chips<T extends { id: string; label: string }>({ value, options, onChange, placeholder, empty }: { value: string[]; options: T[]; onChange: (ids: string[]) => void; placeholder: string; empty?: string }) {
  const byId = new Map(options.map((o) => [o.id, o.label]));
  const left = options.filter((o) => !value.includes(o.id));
  return (
    <div className="flex flex-wrap items-center gap-2">
      {value.map((id) => (
        <span key={id} className="inline-flex items-center gap-1 rounded-full bg-brand/10 py-1 pl-3 pr-1.5 text-sm font-medium text-brand">
          {byId.get(id) ?? "Unknown"}
          <button type="button" className="rounded-full p-0.5 hover:bg-brand/15" aria-label={`Remove ${byId.get(id) ?? "item"}`} onClick={() => onChange(value.filter((v) => v !== id))}><X className="size-3.5" aria-hidden /></button>
        </span>
      ))}
      {left.length ? (
        <Select className="w-auto min-w-44" value="" aria-label={placeholder} onChange={(e) => e.target.value && onChange([...value, e.target.value])}>
          <option value="">{placeholder}</option>
          {left.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
        </Select>
      ) : value.length === 0 && empty ? <span className="text-sm text-muted">{empty}</span> : null}
    </div>
  );
}

function Step({ n, title, hint, children }: { n: number; title: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <Card>
      <CardBody className="flex gap-4">
        <span className="grid size-8 shrink-0 place-items-center rounded-full bg-brand font-display text-sm font-bold text-brand-ink">{n}</span>
        <div className="min-w-0 flex-1 space-y-4">
          <div>
            <h2 className="font-display text-lg font-bold">{title}</h2>
            {hint ? <p className="text-sm text-muted">{hint}</p> : null}
          </div>
          {children}
        </div>
      </CardBody>
    </Card>
  );
}

function RuleEditor({ initial, onClose }: { initial: Rule; onClose: () => void }) {
  const { org } = useOrg();
  const [rule, setRule] = useState<Rule>(initial);
  const [nameTouched, setNameTouched] = useState(Boolean(initial.id));
  const tags = useApi<Tag[]>(`/orgs/${org.id}/tags`);
  const groups = useApi<Group[]>(`/orgs/${org.id}/groups`);
  const integrations = useApi<{ clouds: { kind: Provider }[] }>(`/orgs/${org.id}/integrations`);
  const connected = integrations.data?.clouds.map((c) => c.kind) ?? [];
  const usedProviders = rule.actions.flatMap((a) => ("provider" in a ? [a.provider] : []));
  const providers = [...new Set<Provider>([...connected, ...usedProviders])];
  const m365Skus = useApi<Sku[]>(providers.includes("m365") ? `/orgs/${org.id}/integrations/m365/licences` : null);
  const [preview, setPreview] = useState<{ matched: number; total: number; sample: { personId: string; displayName: string }[] } | null>(null);

  const all = rule.conditions.all ?? [];
  const none = rule.conditions.none ?? [];
  const isTagHas = (c: Condition): c is TagCond => c.type === "tag" && c.op === "has";
  const whoTags = all.filter(isTagHas).map((c) => c.tagId);
  const exceptTags = none.filter(isTagHas).map((c) => c.tagId);
  const otherAll = all.filter((c) => !isTagHas(c));
  const otherNone = none.filter((c) => !isTagHas(c));
  const [advanced, setAdvanced] = useState(otherAll.length + otherNone.length > 0 || rule.actions.some((a) => a.type === "add_alias" || a.type === "provision_onedrive" || (a.type === "ensure_account" && (a.requireApproval || !a.createIfMissing || a.orgUnitPath))));

  const tagName = useMemo(() => new Map((tags.data ?? []).map((t) => [t.externalId, t.name])), [tags.data]);
  const setConditions = (next: { all: Condition[]; none: Condition[] }) => {
    const r = { ...rule, conditions: { all: next.all, ...(next.none.length ? { none: next.none } : {}) } };
    if (!nameTouched) r.name = autoName(r);
    setRule(r);
  };
  const setActions = (actions: Action[]) => {
    const r = { ...rule, actions };
    if (!nameTouched) r.name = autoName(r);
    setRule(r);
  };
  const autoName = (r: Rule) => {
    const t = (r.conditions.all ?? []).filter(isTagHas).map((c) => tagName.get(c.tagId)).filter(Boolean) as string[];
    const ps = [...new Set(r.actions.flatMap((a) => ("provider" in a ? [providerName(a.provider)] : [])))];
    return t.length ? `${list(t)}${ps.length ? ` → ${list(ps)}` : ""}` : "";
  };

  const tagOptions = (tags.data ?? []).map((t) => ({ id: t.externalId, label: t.isSmart ? `${t.name} (smart)` : t.name }));
  const conds = { all, none };
  const ruleBody = (r: Rule) => ({ name: r.name.trim(), description: r.description ?? null, priority: r.priority, enabled: r.enabled, conditions: { all: r.conditions.all ?? [], ...(r.conditions.none?.length ? { none: r.conditions.none } : {}) }, actions: r.actions });

  // Live preview of who matches, shortly after the conditions change.
  const condKey = JSON.stringify(rule.conditions);
  useEffect(() => {
    if (!all.length) { setPreview(null); return; }
    const timer = setTimeout(() => {
      api<{ matched: number; total: number; sample: { personId: string; displayName: string }[] }>(`/orgs/${org.id}/rules/preview`, {
        method: "POST",
        body: { ...ruleBody(rule), name: rule.name || "Preview", enabled: true, actions: rule.actions.length ? rule.actions : [{ type: "ensure_account", provider: providers[0] ?? "m365", createIfMissing: false }] },
      }).then(setPreview, () => setPreview(null));
    }, 500);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [condKey, org.id]);

  const save = useAction(async () => {
    if (rule.id) await api(`/orgs/${org.id}/rules/${rule.id}`, { method: "PATCH", body: ruleBody(rule) });
    else await api(`/orgs/${org.id}/rules`, { method: "POST", body: ruleBody(rule) });
    onClose();
  });
  const del = useAction(async () => {
    await api(`/orgs/${org.id}/rules/${rule.id}`, { method: "DELETE" });
    onClose();
  });

  const summary = sentence(rule, tagName, new Map((groups.data ?? []).map((g) => [g.externalId, g.name])), new Map((m365Skus.data ?? []).map((s) => [s.skuId, s.name])));

  return (
    <>
      <PageHeader title={rule.id ? `Edit “${initial.name}”` : "New rule"} description="Changes take effect at the next sync." actions={<Button onClick={onClose}>Cancel</Button>} />

      <Step n={1} title="Who is it for?" hint="Pick one or more tags from CharitySuite or ChurchSuite. People need every tag you pick. Children are never included.">
        <Field label="People tagged">
          <Chips value={whoTags} options={tagOptions} placeholder={whoTags.length ? "And tagged…" : "Choose a tag…"} empty="No tags imported yet. Run a sync first." onChange={(ids) => setConditions({ ...conds, all: [...ids.map((id): Condition => ({ type: "tag", tagId: id, op: "has" })), ...otherAll] })} />
        </Field>
        <Field label="Except anyone tagged (optional)">
          <Chips value={exceptTags} options={tagOptions.filter((t) => !whoTags.includes(t.id))} placeholder="Choose a tag…" onChange={(ids) => setConditions({ ...conds, none: [...ids.map((id): Condition => ({ type: "tag", tagId: id, op: "has" })), ...otherNone] })} />
        </Field>
        {advanced ? (
          <div className="space-y-3 rounded-xl border border-line p-4">
            <p className="text-sm font-medium">More conditions</p>
            <CondList label="And" list={otherAll} onChange={(l) => setConditions({ ...conds, all: [...all.filter(isTagHas), ...l] })} tags={tagOptions} />
            <CondList label="Except" list={otherNone} onChange={(l) => setConditions({ ...conds, none: [...none.filter(isTagHas), ...l] })} tags={tagOptions} />
          </div>
        ) : null}
        <p className="text-sm" aria-live="polite">
          {preview ? <><span className="font-semibold tabular-nums">{preview.matched}</span> of {preview.total} people match{preview.sample.length ? <span className="text-muted">: {preview.sample.slice(0, 6).map((s) => s.displayName).join(", ")}{preview.matched > 6 ? "…" : ""}</span> : null}</> : all.length ? <span className="text-muted">Checking who matches…</span> : null}
        </p>
      </Step>

      <Step n={2} title="What do they get?" hint={providers.length ? undefined : "Connect Microsoft 365 or Google Workspace under Integrations first."}>
        {providers.map((p) => (
          <ProviderOutcome key={p} provider={p} actions={rule.actions} onChange={setActions} groups={(groups.data ?? []).filter((g) => g.provider === p && !g.isDynamic)} skus={p === "m365" ? m365Skus.data ?? null : null} advanced={advanced} />
        ))}
        {advanced && providers.includes("m365") ? (
          <Checkbox label="Prepare their OneDrive before they first sign in" checked={rule.actions.some((a) => a.type === "provision_onedrive")} onChange={(e) => setActions(e.target.checked ? [...rule.actions, { type: "provision_onedrive" }] : rule.actions.filter((a) => a.type !== "provision_onedrive"))} />
        ) : null}
      </Step>

      <Step n={3} title="Name and save">
        <div className="grid gap-4 md:grid-cols-[1fr_auto]">
          <Field label="Rule name"><Input value={rule.name} onChange={(e) => { setNameTouched(true); setRule({ ...rule, name: e.target.value }); }} placeholder="Volunteers → Microsoft 365" /></Field>
          <div className="pt-7"><Checkbox label="Turned on" checked={rule.enabled} onChange={(e) => setRule({ ...rule, enabled: e.target.checked })} /></div>
          {advanced ? <Field label="Priority" hint="Lower numbers win when two rules give the same thing in different ways."><Input type="number" min={0} max={10000} value={rule.priority} onChange={(e) => setRule({ ...rule, priority: Number(e.target.value) })} /></Field> : null}
        </div>
        <div className="rounded-xl bg-subtle p-4 text-sm">
          <p className="text-xs font-semibold uppercase tracking-[0.06em] text-muted">In one sentence</p>
          <p className="mt-1">{summary.who} <span className="font-semibold">get</span> {summary.gets}.</p>
        </div>
      </Step>

      {save.error ? <Alert>{save.error}</Alert> : null}
      {del.error ? <Alert>{del.error}</Alert> : null}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          {rule.id ? <Button variant="ghost" pending={del.pending} onClick={() => del.run()}>Delete rule</Button> : null}
          <button type="button" className="text-sm text-brand hover:underline" onClick={() => setAdvanced(!advanced)}>{advanced ? "Hide advanced options" : "Show advanced options"}</button>
        </div>
        <Button variant="primary" disabled={!rule.name.trim() || (!whoTags.length && !otherAll.length) || !rule.actions.length} pending={save.pending} onClick={() => save.run()}>Save rule</Button>
      </div>
      {rule.id ? <p className="text-right text-xs text-muted">Deleting a rule leaves what it gave in place, no longer managed.</p> : null}
    </>
  );
}

/** Everything one rule gives in one cloud, as toggles and pickers instead of a list of actions. */
function ProviderOutcome({ provider: p, actions, onChange, groups, skus, advanced }: { provider: Provider; actions: Action[]; onChange: (a: Action[]) => void; groups: Group[]; skus: Sku[] | null; advanced: boolean }) {
  const mine = (t: Action["type"]) => actions.filter((a) => a.type === t && "provider" in a && a.provider === p);
  const others = (t: Action["type"]) => actions.filter((a) => !(a.type === t && "provider" in a && a.provider === p));
  const acct = mine("ensure_account")[0] as Extract<Action, { type: "ensure_account" }> | undefined;
  const groupIds = (mine("add_to_group") as Extract<Action, { type: "add_to_group" }>[]).map((a) => a.groupId);
  const skuIds = (mine("assign_licence") as Extract<Action, { type: "assign_licence" }>[]).map((a) => a.skuId);
  const alias = mine("add_alias")[0] as Extract<Action, { type: "add_alias" }> | undefined;
  const flag = (t: "sync_photo" | "sync_calendar" | "write_back_email", on: boolean) => onChange(on ? [...others(t), { type: t, provider: p }] : others(t));
  const setAcct = (a: Extract<Action, { type: "ensure_account" }> | null) => onChange(a ? [...others("ensure_account"), a] : others("ensure_account"));
  const skuOptions = skus ? skus.map((s) => ({ id: s.skuId, label: s.total != null ? `${s.name} (${(s.total ?? 0) - (s.consumed ?? 0)} free)` : s.name })) : skuIds.map((id) => ({ id, label: id }));
  return (
    <div className="space-y-4 rounded-xl border border-line p-4">
      <div className="flex items-center justify-between gap-3">
        <p className="font-semibold">{providerName(p)}</p>
      </div>
      <Checkbox label={`A ${providerName(p)} account`} hint="Existing accounts are linked and kept as they are. A new one is created only if none is found." checked={Boolean(acct)} onChange={(e) => setAcct(e.target.checked ? { type: "ensure_account", provider: p, createIfMissing: true } : null)} />
      {acct && advanced ? (
        <div className="ml-6 space-y-2">
          <Checkbox label="Only link existing accounts, never create one" checked={!acct.createIfMissing} onChange={(e) => setAcct({ ...acct, createIfMissing: !e.target.checked })} />
          <Checkbox label="Ask for approval before creating an account" hint="Even when approvals are switched off in Settings." checked={acct.requireApproval ?? false} onChange={(e) => setAcct({ ...acct, requireApproval: e.target.checked })} />
          {p === "google" ? <Field label="Organisational unit"><Input className="w-64" placeholder="/Volunteers" value={acct.orgUnitPath ?? ""} onChange={(e) => setAcct({ ...acct, orgUnitPath: e.target.value || undefined })} /></Field> : null}
        </div>
      ) : null}
      <Field label="Groups">
        <Chips value={groupIds} options={groups.map((g) => ({ id: g.externalId, label: g.name }))} placeholder="Add a group…" empty="No groups found." onChange={(ids) => onChange([...others("add_to_group"), ...ids.map((groupId): Action => ({ type: "add_to_group", provider: p, groupId }))])} />
      </Field>
      {p === "m365" || skuIds.length ? (
        <Field label="Licences">
          {skus || skuIds.length ? (
            <Chips value={skuIds} options={skuOptions} placeholder="Add a licence…" empty="No licences found." onChange={(ids) => onChange([...others("assign_licence"), ...ids.map((skuId): Action => ({ type: "assign_licence", provider: p, skuId }))])} />
          ) : <p className="text-sm text-muted">Licences show here once StewardSync can read them from Microsoft 365.</p>}
        </Field>
      ) : null}
      <div className="grid gap-2 sm:grid-cols-2">
        <Checkbox label="Copy their profile photo" checked={mine("sync_photo").length > 0} onChange={(e) => flag("sync_photo", e.target.checked)} />
        <Checkbox label="Put their rota in their calendar" checked={mine("sync_calendar").length > 0} onChange={(e) => flag("sync_calendar", e.target.checked)} />
        <Checkbox label="Make the new address their main email in the source" hint="Their old address is kept in a contact note." checked={mine("write_back_email").length > 0} onChange={(e) => flag("write_back_email", e.target.checked)} />
      </div>
      {advanced ? (
        <Field label="Extra email alias (optional)" hint="Tokens: {first}, {last}, {f}, {l}.">
          <Input className="w-72" placeholder="{first}.{last}@volunteers.org" value={alias?.pattern ?? ""} onChange={(e) => onChange(e.target.value ? [...others("add_alias"), { type: "add_alias", provider: p, pattern: e.target.value }] : others("add_alias"))} />
        </Field>
      ) : null}
    </div>
  );
}

/** Advanced conditions: fields, login users, and "doesn't have" tags. */
function CondList({ label, list: items, onChange, tags }: { label: string; list: Condition[]; onChange: (l: Condition[]) => void; tags: { id: string; label: string }[] }) {
  const set = (i: number, c: Condition) => onChange(items.map((x, j) => (j === i ? c : x)));
  return (
    <div className="space-y-2">
      {items.map((c, i) => (
        <div key={i} className="flex flex-wrap items-center gap-2 text-sm">
          <span className="w-14 text-muted">{label}</span>
          <Select className="w-auto" value={c.type === "tag" ? "tag_lacks" : c.type} onChange={(e) => { const t = e.target.value; set(i, t === "tag_lacks" ? { type: "tag", tagId: "", op: "lacks" } : t === "attribute" ? { type: "attribute", field: "email", op: "ends_with", value: "" } : { type: "has_login_user" }); }}>
            <option value="attribute">a field</option><option value="has_login_user">has a login</option><option value="tag_lacks">doesn&apos;t have a tag</option>
          </Select>
          {c.type === "tag" ? <Select className="w-auto min-w-44" value={c.tagId} onChange={(e) => set(i, { ...c, tagId: e.target.value })}><option value="">Choose a tag…</option>{tags.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}</Select> : null}
          {c.type === "attribute" ? (
            <>
              <Select className="w-auto" value={c.field} onChange={(e) => set(i, { ...c, field: e.target.value as "email" })}>{Object.entries(FIELD_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
              <Select className="w-auto" value={c.op} onChange={(e) => set(i, { ...c, op: e.target.value as "equals" })}>{Object.entries(OP_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
              {c.op !== "present" && c.op !== "absent" ? <Input className="w-48" value={c.value ?? ""} onChange={(e) => set(i, { ...c, value: e.target.value })} /> : null}
            </>
          ) : null}
          <Button size="sm" variant="ghost" onClick={() => onChange(items.filter((_, j) => j !== i))}>Remove</Button>
        </div>
      ))}
      <Button size="sm" onClick={() => onChange([...items, { type: "attribute", field: "email", op: "ends_with", value: "" }])}>{label === "And" ? "Add a condition" : "Add an exception"}</Button>
    </div>
  );
}
