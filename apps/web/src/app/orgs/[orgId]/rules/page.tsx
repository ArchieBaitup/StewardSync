"use client";

import { useState } from "react";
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
type Condition = { type: "tag"; tagId: string; op: "has" | "lacks" } | { type: "attribute"; field: "email" | "firstName" | "lastName" | "siteId"; op: "equals" | "contains" | "ends_with" | "present" | "absent"; value?: string } | { type: "has_login_user" };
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

const ACTION_LABELS: Record<Action["type"], string> = {
  ensure_account: "Give them an account",
  assign_licence: "Assign a licence",
  add_to_group: "Add to a group",
  add_alias: "Add an email alias",
  sync_photo: "Copy their profile photo",
  sync_calendar: "Add their rota to their calendar",
  write_back_email: "Make the new address their main email in the source (old one kept in a note)",
  provision_onedrive: "Prepare their OneDrive",
};

function describe(c: Condition, tags: Map<string, string>): string {
  if (c.type === "tag") return `${c.op === "has" ? "has" : "doesn't have"} the tag “${tags.get(c.tagId) ?? c.tagId}”`;
  if (c.type === "has_login_user") return "has a login user";
  return `${c.field} ${c.op.replace("_", " ")}${c.value ? ` “${c.value}”` : ""}`;
}

export default function Rules() {
  const { org, can } = useOrg();
  const rules = useApi<(Rule & { id: string; version: number })[]>(`/orgs/${org.id}/rules`);
  const tags = useApi<{ externalId: string; name: string }[]>(`/orgs/${org.id}/tags`);
  const [editing, setEditing] = useState<Rule | null>(null);
  const tagNames = new Map((tags.data ?? []).map((t) => [t.externalId, t.name]));
  const toggle = useAction(async (r: Rule & { id: string }) => {
    await api(`/orgs/${org.id}/rules/${r.id}`, { method: "PATCH", body: { enabled: !r.enabled } });
    rules.reload();
  });
  if (editing) return <RuleEditor initial={editing} onClose={() => { setEditing(null); rules.reload(); }} />;
  return (
    <>
      <PageHeader
        title="Automation rules"
        description="Rules decide who gets what. When someone stops matching every rule, StewardSync takes back only what its rules gave them and disables the account. Nothing is ever deleted."
        actions={can("rules.manage") ? <Button variant="primary" onClick={() => setEditing({ name: "", priority: 100, enabled: true, conditions: { all: [] }, actions: [] })}>New rule</Button> : null}
      />
      {toggle.error ? <Alert>{toggle.error}</Alert> : null}
      {rules.loading && !rules.data ? <Loading /> : null}
      {rules.data?.length === 0 ? <Card><Empty title="No rules yet">Start with one like “Volunteers get a Microsoft 365 account”.</Empty></Card> : null}
      {rules.data?.map((r) => (
        <Card key={r.id} className={r.enabled ? "" : "opacity-70"}>
          <CardHeader
            title={<>{r.name} {r.enabled ? null : <Badge>Paused</Badge>}</>}
            description={r.description ?? undefined}
            actions={can("rules.manage") ? <><Button size="sm" onClick={() => toggle.run(r)}>{r.enabled ? "Pause" : "Resume"}</Button><Button size="sm" onClick={() => setEditing(r)}>Edit</Button></> : null}
          />
          <CardBody className="grid gap-3 text-sm md:grid-cols-2">
            <div>
              <p className="text-xs font-medium uppercase tracking-wide text-muted">Who</p>
              <ul className="mt-1 list-disc pl-5">
                {(r.conditions.all ?? []).map((c, i) => <li key={i}>{describe(c, tagNames)}</li>)}
                {(r.conditions.none ?? []).map((c, i) => <li key={`n${i}`}>and not: {describe(c, tagNames)}</li>)}
              </ul>
            </div>
            <div>
              <p className="text-xs font-medium uppercase tracking-wide text-muted">Gets</p>
              <ul className="mt-1 list-disc pl-5">{r.actions.map((a, i) => <li key={i}>{ACTION_LABELS[a.type]}{"provider" in a ? ` (${providerName(a.provider)})` : ""}{a.type === "ensure_account" && a.requireApproval ? " · needs approval" : ""}</li>)}</ul>
            </div>
          </CardBody>
        </Card>
      ))}
    </>
  );
}

function RuleEditor({ initial, onClose }: { initial: Rule; onClose: () => void }) {
  const { org } = useOrg();
  const [rule, setRule] = useState<Rule>(initial);
  const tags = useApi<{ externalId: string; name: string; isSmart: boolean }[]>(`/orgs/${org.id}/tags`);
  const groups = useApi<{ provider: string; externalId: string; name: string; isDynamic: boolean }[]>(`/orgs/${org.id}/groups`);
  const integrations = useApi<{ clouds: { kind: Provider }[] }>(`/orgs/${org.id}/integrations`);
  const providers = integrations.data?.clouds.map((c) => c.kind) ?? [];
  const defaultProvider: Provider = providers[0] ?? "m365";
  const m365Skus = useApi<{ skuId: string; name: string; total: number | null; consumed: number | null }[]>(providers.includes("m365") ? `/orgs/${org.id}/integrations/m365/licences` : null);
  const [preview, setPreview] = useState<{ matched: number; total: number; sample: { personId: string; displayName: string }[] } | null>(null);
  const all = rule.conditions.all ?? [];
  const none = rule.conditions.none ?? [];
  const setConds = (k: "all" | "none", list: Condition[]) => setRule({ ...rule, conditions: { ...rule.conditions, [k]: list } });
  const setAction = (i: number, a: Action) => setRule({ ...rule, actions: rule.actions.map((x, j) => (j === i ? a : x)) });
  const save = useAction(async () => {
    const body = { name: rule.name, description: rule.description ?? null, priority: rule.priority, enabled: rule.enabled, conditions: { all, ...(none.length ? { none } : {}) }, actions: rule.actions };
    if (rule.id) await api(`/orgs/${org.id}/rules/${rule.id}`, { method: "PATCH", body });
    else await api(`/orgs/${org.id}/rules`, { method: "POST", body });
    onClose();
  });
  const del = useAction(async () => {
    await api(`/orgs/${org.id}/rules/${rule.id}`, { method: "DELETE" });
    onClose();
  });
  const runPreview = useAction(async () => setPreview(await api(`/orgs/${org.id}/rules/preview`, { method: "POST", body: { name: rule.name || "Preview", priority: rule.priority, enabled: true, conditions: { all, ...(none.length ? { none } : {}) }, actions: rule.actions.length ? rule.actions : [{ type: "ensure_account", provider: defaultProvider, createIfMissing: false }] } })));

  const condEditor = (k: "all" | "none", list: Condition[]) => (
    <div className="space-y-2">
      {list.map((c, i) => (
        <div key={i} className="flex flex-wrap items-center gap-2">
          <Select className="w-auto" value={c.type} onChange={(e) => { const t = e.target.value; const n: Condition = t === "tag" ? { type: "tag", tagId: "", op: "has" } : t === "attribute" ? { type: "attribute", field: "email", op: "ends_with", value: "" } : { type: "has_login_user" }; setConds(k, list.map((x, j) => (j === i ? n : x))); }}>
            <option value="tag">Tag</option><option value="attribute">Field</option><option value="has_login_user">Has a login user</option>
          </Select>
          {c.type === "tag" ? (
            <>
              <Select className="w-auto" value={c.op} onChange={(e) => setConds(k, list.map((x, j) => (j === i ? { ...c, op: e.target.value as "has" | "lacks" } : x)))}><option value="has">has</option><option value="lacks">doesn&apos;t have</option></Select>
              <Select className="w-auto min-w-48" value={c.tagId} onChange={(e) => setConds(k, list.map((x, j) => (j === i ? { ...c, tagId: e.target.value } : x)))}><option value="">Choose a tag…</option>{tags.data?.map((t) => <option key={t.externalId} value={t.externalId}>{t.name}</option>)}</Select>
            </>
          ) : null}
          {c.type === "attribute" ? (
            <>
              <Select className="w-auto" value={c.field} onChange={(e) => setConds(k, list.map((x, j) => (j === i ? { ...c, field: e.target.value as "email" } : x)))}><option value="email">Email</option><option value="firstName">First name</option><option value="lastName">Last name</option><option value="siteId">Site</option></Select>
              <Select className="w-auto" value={c.op} onChange={(e) => setConds(k, list.map((x, j) => (j === i ? { ...c, op: e.target.value as "equals" } : x)))}><option value="equals">is</option><option value="contains">contains</option><option value="ends_with">ends with</option><option value="present">is set</option><option value="absent">is empty</option></Select>
              {c.op !== "present" && c.op !== "absent" ? <Input className="w-48" value={c.value ?? ""} onChange={(e) => setConds(k, list.map((x, j) => (j === i ? { ...c, value: e.target.value } : x)))} /> : null}
            </>
          ) : null}
          <Button size="sm" variant="ghost" onClick={() => setConds(k, list.filter((_, j) => j !== i))} aria-label="Remove condition">Remove</Button>
        </div>
      ))}
      <Button size="sm" onClick={() => setConds(k, [...list, { type: "tag", tagId: "", op: "has" }])}>Add condition</Button>
    </div>
  );

  return (
    <>
      <PageHeader title={rule.id ? `Edit “${initial.name}”` : "New rule"} description="Changes take effect at the next sync. Use “Preview” to check who's affected first." actions={<Button onClick={onClose}>Cancel</Button>} />
      <Card>
        <CardBody className="grid gap-4 md:grid-cols-3">
          <Field label="Name"><Input value={rule.name} onChange={(e) => setRule({ ...rule, name: e.target.value })} placeholder="Volunteer accounts" /></Field>
          <Field label="Priority" hint="Lower numbers win when two rules give the same thing."><Input type="number" min={0} max={10000} value={rule.priority} onChange={(e) => setRule({ ...rule, priority: Number(e.target.value) })} /></Field>
          <div className="pt-6"><Checkbox label="Enabled" checked={rule.enabled} onChange={(e) => setRule({ ...rule, enabled: e.target.checked })} /></div>
        </CardBody>
      </Card>
      <Card>
        <CardHeader title="Who this rule is for" description="People must match every condition. Children are never included." />
        <CardBody className="space-y-5">
          {condEditor("all", all)}
          <div>
            <p className="mb-2 text-sm font-medium">Except people who match any of these</p>
            {condEditor("none", none)}
          </div>
          <div className="flex items-center gap-3 border-t border-line pt-4">
            <Button pending={runPreview.pending} onClick={() => runPreview.run()}>Preview who matches</Button>
            {preview ? <span className="text-sm">{preview.matched} of {preview.total} people{preview.sample.length ? `: ${preview.sample.slice(0, 8).map((s) => s.displayName).join(", ")}${preview.matched > 8 ? "…" : ""}` : ""}</span> : null}
          </div>
          {runPreview.error ? <Alert>{runPreview.error}</Alert> : null}
        </CardBody>
      </Card>
      <Card>
        <CardHeader title="What they get" />
        <CardBody className="space-y-3">
          {rule.actions.map((a, i) => (
            <div key={i} className="flex flex-wrap items-center gap-2 rounded-md border border-line p-3">
              <span className="min-w-56 text-sm font-medium">{ACTION_LABELS[a.type]}</span>
              {"provider" in a ? <Select className="w-auto" value={a.provider} onChange={(e) => setAction(i, { ...a, provider: e.target.value as Provider })}>{(providers.length ? providers : (["m365", "google"] as Provider[])).map((p) => <option key={p} value={p}>{providerName(p)}</option>)}</Select> : null}
              {a.type === "ensure_account" ? <><Checkbox label="Create one if missing" checked={a.createIfMissing} onChange={(e) => setAction(i, { ...a, createIfMissing: e.target.checked })} /><Checkbox label="Ask for approval before creating" checked={a.requireApproval ?? false} onChange={(e) => setAction(i, { ...a, requireApproval: e.target.checked })} />{a.provider === "google" ? <Input className="w-48" placeholder="Org unit, e.g. /Volunteers" value={a.orgUnitPath ?? ""} onChange={(e) => setAction(i, { ...a, orgUnitPath: e.target.value || undefined } as Action)} /> : null}</> : null}
              {a.type === "assign_licence" ? (a.provider === "m365" && m365Skus.data ? <Select className="w-auto" value={a.skuId} onChange={(e) => setAction(i, { ...a, skuId: e.target.value })}><option value="">Choose a licence…</option>{m365Skus.data.map((s) => <option key={s.skuId} value={s.skuId}>{s.name}{s.total != null ? ` (${(s.total ?? 0) - (s.consumed ?? 0)} free)` : ""}</option>)}</Select> : <Input className="w-72" placeholder="Licence SKU id" value={a.skuId} onChange={(e) => setAction(i, { ...a, skuId: e.target.value })} />) : null}
              {a.type === "add_to_group" ? <Select className="w-auto min-w-48" value={a.groupId} onChange={(e) => setAction(i, { ...a, groupId: e.target.value })}><option value="">Choose a group…</option>{groups.data?.filter((g) => g.provider === a.provider && !g.isDynamic).map((g) => <option key={g.externalId} value={g.externalId}>{g.name}</option>)}</Select> : null}
              {a.type === "add_alias" ? <Input className="w-72" placeholder="{first}.{last}@volunteers.org" value={a.pattern} onChange={(e) => setAction(i, { ...a, pattern: e.target.value })} /> : null}
              <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setRule({ ...rule, actions: rule.actions.filter((_, j) => j !== i) })}>Remove</Button>
            </div>
          ))}
          <Select
            className="w-auto"
            value=""
            aria-label="Add an action"
            onChange={(e) => {
              const t = e.target.value as Action["type"];
              const p = defaultProvider;
              const a: Action = t === "ensure_account" ? { type: t, provider: p, createIfMissing: true } : t === "assign_licence" ? { type: t, provider: p, skuId: "" } : t === "add_to_group" ? { type: t, provider: p, groupId: "" } : t === "add_alias" ? { type: t, provider: p, pattern: "" } : t === "provision_onedrive" ? { type: t } : { type: t, provider: p };
              setRule({ ...rule, actions: [...rule.actions, a] });
            }}
          >
            <option value="">Add an action…</option>
            {Object.entries(ACTION_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </Select>
        </CardBody>
      </Card>
      {save.error ? <Alert>{save.error}</Alert> : null}
      {del.error ? <Alert>{del.error}</Alert> : null}
      <div className="flex justify-between">
        {rule.id ? <Button variant="ghost" pending={del.pending} onClick={() => del.run()}>Delete rule (what it gave stays, unmanaged)</Button> : <span />}
        <Button variant="primary" pending={save.pending} onClick={() => save.run()}>Save rule</Button>
      </div>
    </>
  );
}
