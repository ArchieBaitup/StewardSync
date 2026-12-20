"use client";

import { useEffect, useState } from "react";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Alert, Loading } from "@/components/ui/feedback";
import { Checkbox, Field, Input, Select } from "@/components/ui/form";
import { api } from "@/lib/api";
import { providerName } from "@/lib/format";
import { useAction, useApi } from "@/lib/hooks";
import { useOrg } from "@/lib/session";
import { BrandingCard } from "./branding-card";

interface Settings {
  attributeAuthority: Record<string, string>;
  syncSchedule: string[];
  massChangePercent: number;
  massChangeAbsolute: number;
  offboardingAction: string;
  offboardingGraceDays: number;
  emailWriteBack: boolean;
  photoSync: boolean;
  childrenEnabled: boolean;
  approvalMode: "every_change" | "automatic";
  notifyEmails: string[];
  retention: { runDays?: number; auditDays?: number };
}
interface Policy { provider: string | null; domain: string; pattern: string }

const ATTRS: { id: string; label: string; options: string[] }[] = [
  { id: "firstName", label: "First name", options: ["source", "cloud"] },
  { id: "lastName", label: "Last name", options: ["source", "cloud"] },
  { id: "displayName", label: "Display name", options: ["source", "cloud"] },
  { id: "photo", label: "Photo", options: ["source", "cloud"] },
  { id: "username", label: "Username", options: ["cloud"] },
  { id: "aliases", label: "Aliases", options: ["platform", "cloud"] },
  { id: "licences", label: "Licences", options: ["platform", "cloud"] },
];
const AUTH_LABEL: Record<string, string> = { source: "Source system wins", cloud: "Don't update it", platform: "StewardSync rules" };
const DEFAULTS: Record<string, string> = { firstName: "source", lastName: "source", displayName: "source", photo: "source", username: "cloud", aliases: "platform", licences: "platform" };

/** "0 6 * * *" <-> "06:00" for the simple daily schedule editor. */
const toTime = (cron: string) => {
  const m = cron.match(/^(\d{1,2}) (\d{1,2}) \* \* \*$/);
  return m ? `${m[2]!.padStart(2, "0")}:${m[1]!.padStart(2, "0")}` : null;
};
const toCron = (t: string) => {
  const [h, m] = t.split(":");
  return `${Number(m)} ${Number(h)} * * *`;
};

export default function SettingsPage() {
  const { org, can } = useOrg();
  const d = useApi<{ settings: Settings; usernamePolicies: Policy[] }>(`/orgs/${org.id}/settings`);
  const integrations = useApi<{ clouds: { kind: string }[] }>(`/orgs/${org.id}/integrations`);
  const [s, setS] = useState<Settings | null>(null);
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    if (d.data) setS(d.data.settings);
  }, [d.data]);
  const save = useAction(async () => {
    const v = s!;
    const body: Record<string, unknown> = {
      attributeAuthority: v.attributeAuthority,
      syncSchedule: v.syncSchedule,
      massChangePercent: v.massChangePercent,
      massChangeAbsolute: v.massChangeAbsolute,
      offboardingAction: v.offboardingAction,
      offboardingGraceDays: v.offboardingGraceDays,
      emailWriteBack: v.emailWriteBack,
      photoSync: v.photoSync,
      childrenEnabled: v.childrenEnabled,
      notifyEmails: v.notifyEmails.filter(Boolean),
      retention: v.retention,
    };
    // Only send the approval mode when it changed: it needs a recent sign-in.
    if (v.approvalMode !== d.data!.settings.approvalMode) body.approvalMode = v.approvalMode;
    await api(`/orgs/${org.id}/settings`, { method: "PATCH", body });
    setSaved(true);
    d.reload();
  });
  if (!s || !d.data) return d.error ? <Alert>{d.error.message}</Alert> : <Loading />;
  const edit = can("organisation.update");
  const times = s.syncSchedule.map(toTime);
  const simple = times.every(Boolean);
  const upd = (p: Partial<Settings>) => { setSaved(false); setS({ ...s, ...p }); };
  return (
    <>
      <PageHeader title="Settings" description="How StewardSync behaves for this organisation. Times are UK time." />
      <BrandingCard />
      <fieldset disabled={!edit} className="space-y-6">
        <Card>
          <CardHeader title="Approvals" description="Choose whether an administrator reviews changes before they reach Microsoft 365, Google Workspace or the source system." />
          <CardBody className="space-y-3">
            <Checkbox
              label="Ask for approval before each change"
              hint="Every sync lists what it wants to do and waits. Approve changes one by one, a selection, or all at once. Turn this off to let syncs apply changes automatically."
              checked={s.approvalMode === "every_change"}
              disabled={!can("approvals.decide")}
              onChange={(e) => upd({ approvalMode: e.target.checked ? "every_change" : "automatic" })}
            />
            {s.approvalMode === "automatic" ? <Alert tone="warn">Fully automatic. Changes apply as soon as a sync runs. The safety limits below still stop large removals for review.</Alert> : null}
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Schedule" description="Automatic syncs. You can also sync at any time from the sync centre." />
          <CardBody className="space-y-3">
            {simple ? (
              <div className="flex flex-wrap items-center gap-2">
                {times.map((t, i) => (
                  <span key={i} className="flex items-center gap-1">
                    <Input type="time" className="w-32" value={t!} onChange={(e) => upd({ syncSchedule: s.syncSchedule.map((c, j) => (j === i ? toCron(e.target.value) : c)) })} aria-label={`Sync time ${i + 1}`} />
                    <Button size="sm" variant="ghost" onClick={() => upd({ syncSchedule: s.syncSchedule.filter((_, j) => j !== i) })}>Remove</Button>
                  </span>
                ))}
                {s.syncSchedule.length < 6 ? <Button size="sm" onClick={() => upd({ syncSchedule: [...s.syncSchedule, "0 12 * * *"] })}>Add a time</Button> : null}
              </div>
            ) : <p className="font-mono text-sm">{s.syncSchedule.join(" · ")}</p>}
            {s.syncSchedule.length === 0 ? <Alert tone="warn">No automatic syncs. Changes only happen when someone starts a sync.</Alert> : null}
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Safety limits" description="If a sync would remove access from more people than this, it stops and waits for an administrator." />
          <CardBody className="grid gap-4 md:grid-cols-2">
            <Field label="At most this many people" hint="Absolute limit."><Input type="number" min={1} value={s.massChangeAbsolute} onChange={(e) => upd({ massChangeAbsolute: Number(e.target.value) })} /></Field>
            <Field label="Or this percentage of managed accounts" hint="Whichever is smaller applies."><Input type="number" min={1} max={100} value={s.massChangePercent} onChange={(e) => upd({ massChangePercent: Number(e.target.value) })} /></Field>
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="When someone no longer qualifies" description="Accounts are never deleted automatically." />
          <CardBody className="grid gap-4 md:grid-cols-2">
            <Field label="What happens"><Select value={s.offboardingAction} onChange={(e) => upd({ offboardingAction: e.target.value })}><option value="disable">Remove what the rules gave, then disable the account</option><option value="remove_access">Only remove what the rules gave; keep the account enabled</option></Select></Field>
            <Field label="Wait this many days first" hint="Gives time for tags to be fixed after a mistake."><Input type="number" min={0} max={90} value={s.offboardingGraceDays} onChange={(e) => upd({ offboardingGraceDays: Number(e.target.value) })} /></Field>
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Which system wins" description="Sync is one way: CharitySuite or ChurchSuite is the source of truth, and cloud changes are never copied back. Choose which details it keeps up to date. Usernames are never changed." />
          <CardBody className="grid gap-3 md:grid-cols-2">
            {ATTRS.map((a) => (
              <Field key={a.id} label={a.label}>
                <Select value={s.attributeAuthority[a.id] ?? DEFAULTS[a.id]} disabled={a.options.length === 1} onChange={(e) => upd({ attributeAuthority: { ...s.attributeAuthority, [a.id]: e.target.value } })}>
                  {a.options.map((o) => <option key={o} value={o}>{AUTH_LABEL[o]}</option>)}
                </Select>
              </Field>
            ))}
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Data" />
          <CardBody className="space-y-3">
            <Checkbox label="Write the new organisation address back to the source" hint="Becomes the person's main email in CharitySuite or ChurchSuite. Their previous personal address is saved in a contact note first." checked={s.emailWriteBack} onChange={(e) => upd({ emailWriteBack: e.target.checked })} />
            <Checkbox label="Copy profile photos" checked={s.photoSync} onChange={(e) => upd({ photoSync: e.target.checked })} />
            <Checkbox label="Allow accounts for children" hint="Not available in this version: StewardSync never reads children's records. Adding it will need its own DPIA and safeguarding sign-off." checked={false} disabled onChange={() => undefined} />
            <div className="grid gap-3 md:grid-cols-2">
              <Field label="Keep sync history for (days)" hint="Default 365. Runs and their change details are deleted after this. Minimum 30."><Input type="number" min={30} max={3650} value={s.retention?.runDays ?? 365} onChange={(e) => upd({ retention: { ...s.retention, runDays: Number(e.target.value) } })} /></Field>
              <Field label="Keep the audit log for (days)" hint="Default 2190 (6 years). Minimum 90."><Input type="number" min={90} max={3650} value={s.retention?.auditDays ?? 2190} onChange={(e) => upd({ retention: { ...s.retention, auditDays: Number(e.target.value) } })} /></Field>
            </div>
            <Field label="Send alerts to" hint="Comma-separated. Stored now; alert emails are sent once an email provider is configured (see ROADMAP)."><Input value={s.notifyEmails.join(", ")} onChange={(e) => upd({ notifyEmails: e.target.value.split(",").map((x) => x.trim()) })} /></Field>
          </CardBody>
        </Card>
      </fieldset>
      {save.error ? <Alert>{save.error}</Alert> : null}
      {saved ? <Alert tone="ok">Saved.</Alert> : null}
      {edit ? <div className="flex justify-end"><Button variant="primary" pending={save.pending} onClick={() => save.run()}>Save settings</Button></div> : null}
      {integrations.data?.clouds.map((c) => <PolicyCard key={c.kind} provider={c.kind} current={d.data!.usernamePolicies.find((p) => p.provider === c.kind)} edit={edit} />)}
    </>
  );
}

function PolicyCard({ provider, current, edit }: { provider: string; current: Policy | undefined; edit: boolean }) {
  const { org } = useOrg();
  const [domain, setDomain] = useState(current?.domain ?? "");
  const [pattern, setPattern] = useState(current?.pattern ?? "{first}.{last}");
  const [example, setExample] = useState<string | null>(null);
  const save = useAction(async () => setExample((await api<{ example: string }>(`/orgs/${org.id}/username-policies`, { method: "PUT", body: { provider, domain, pattern } })).example));
  return (
    <Card>
      <CardHeader title={`New ${providerName(provider)} usernames`} description="Only used when StewardSync creates an account. Existing accounts keep their names. Clashes get a number added." />
      <CardBody className="grid gap-4 md:grid-cols-3">
        <Field label="Pattern" hint="{first} {last} {f} {l}"><Select value={pattern} disabled={!edit} onChange={(e) => setPattern(e.target.value)}>{["{first}.{last}", "{first}{last}", "{f}{last}", "{first}.{l}", "{first}"].map((p) => <option key={p}>{p}</option>)}</Select></Field>
        <Field label="Domain"><Input value={domain} disabled={!edit} onChange={(e) => setDomain(e.target.value)} placeholder="volunteers.example.org" /></Field>
        <div className="pt-6">{edit ? <Button pending={save.pending} disabled={!domain} onClick={() => save.run()}>Save</Button> : null}{example ? <span className="ml-3 text-sm">e.g. {example}</span> : null}</div>
        {save.error ? <div className="md:col-span-3"><Alert>{save.error}</Alert></div> : null}
      </CardBody>
    </Card>
  );
}
