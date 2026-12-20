"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import { PageHeader } from "@/components/page-header";
import { RunFollower } from "@/components/run-follower";
import { Badge, statusTone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Alert, Dialog, Loading } from "@/components/ui/feedback";
import { Field, Input, Select, Textarea } from "@/components/ui/form";
import { Table, Td, Th } from "@/components/ui/table";
import { api } from "@/lib/api";
import { ago, OP_LABELS, providerName, when } from "@/lib/format";
import { useAction, useApi } from "@/lib/hooks";
import { useOrg } from "@/lib/session";
import type { Permission } from "@stewardsync/core/rbac";

interface Identity {
  id: string;
  provider: "m365" | "google";
  externalId: string;
  username: string;
  primaryEmail: string | null;
  aliases: string[];
  displayName: string | null;
  accountEnabled: boolean;
  licences: string[];
  createdByUs: boolean;
  missingSince: string | null;
}
interface Detail {
  id: string;
  displayName: string;
  status: string;
  statusReason: string | null;
  sourceRecords: { id: string; recordType: string; externalId: string; firstName: string; lastName: string; email: string | null; mobile: string | null; status: string | null; userType: string | null; missingSince: string | null; hasCalendarFeed: boolean; tags: { id: string; name: string }[] }[];
  cloudIdentities: Identity[];
  managed: { provider: string; kind: string; subjectRef: string; targetRef: string; ownerType: string; lostEligibilityAt: string | null }[];
  changes: { id: string; op: string; provider: string; status: string; reason: string; error: string | null; appliedAt: string | null; run: { id: string; createdAt: string; dryRun: boolean } }[];
  groups: { provider: string; externalId: string; name: string }[];
  calendars: { provider: string; status: string; error: string | null; lastRunAt: string | null }[];
}

type ActionId = "disable_user" | "enable_user" | "reset_password" | "revoke_sessions" | "add_alias" | "remove_alias" | "create_tap" | "remove_auth_method" | "google_2sv_off" | "google_backup_codes" | "google_sign_out";
const ACTIONS: { id: ActionId; label: string; perm: Permission; providers: ("m365" | "google")[]; danger?: boolean; needsReason?: boolean; hint: string }[] = [
  { id: "reset_password", label: "Reset password", perm: "identity.password.reset", providers: ["m365", "google"], hint: "Sets a temporary password. They'll choose a new one at next sign-in. You can show the password once on the Credentials page." },
  { id: "revoke_sessions", label: "Sign out everywhere", perm: "identity.sessions.revoke", providers: ["m365"], hint: "Ends their current sessions on all devices." },
  { id: "google_sign_out", label: "Sign out everywhere", perm: "identity.sessions.revoke", providers: ["google"], hint: "Ends their current sessions on all devices." },
  { id: "create_tap", label: "Issue a Temporary Access Pass", perm: "mfa.manage", providers: ["m365"], hint: "A one-time pass, valid for an hour, so they can sign in and set up MFA again." },
  { id: "google_backup_codes", label: "Generate backup codes", perm: "mfa.manage", providers: ["google"], hint: "New 2-Step Verification backup codes. Old codes stop working." },
  { id: "google_2sv_off", label: "Turn off 2-Step Verification", perm: "mfa.manage", providers: ["google"], danger: true, needsReason: true, hint: "Use when someone has lost their phone. They can enrol again straight away." },
  { id: "disable_user", label: "Disable account", perm: "identity.disable", providers: ["m365", "google"], danger: true, needsReason: true, hint: "Blocks sign-in and signs them out. Nothing is deleted. Automatic syncs won't re-enable it until someone does so here." },
  { id: "enable_user", label: "Enable account", perm: "identity.enable", providers: ["m365", "google"], hint: "Lets them sign in again." },
];

function IdentityCard({ ident, onDone }: { ident: Identity; onDone: () => void }) {
  const { org, can } = useOrg();
  const [open, setOpen] = useState<ActionId | null>(null);
  const [reason, setReason] = useState("");
  const [address, setAddress] = useState("");
  const [runId, setRunId] = useState<string | null>(null);
  const [mfaOpen, setMfaOpen] = useState(false);
  const act = useAction(async (action: ActionId, params: Record<string, string> = {}) => {
    const r = await api<{ runId: string }>(`/orgs/${org.id}/identities/${ident.id}/actions`, { method: "POST", body: { action, params, ...(reason ? { reason } : {}) } });
    setRunId(r.runId);
    setOpen(null);
    setReason("");
    setAddress("");
  });
  const current = ACTIONS.find((a) => a.id === open);
  const available = ACTIONS.filter((a) => a.providers.includes(ident.provider) && can(a.perm) && (a.id === "enable_user" ? !ident.accountEnabled : a.id === "disable_user" ? ident.accountEnabled : true));
  return (
    <Card>
      <CardHeader
        title={<>{providerName(ident.provider)} <span className="font-normal text-muted">· {ident.username}</span></>}
        description={ident.createdByUs ? "Created by StewardSync" : "Existing account, linked without renaming"}
        actions={<Badge tone={ident.accountEnabled ? "ok" : "bad"}>{ident.accountEnabled ? "Enabled" : "Disabled"}</Badge>}
      />
      <CardBody className="space-y-4 text-sm">
        <dl className="grid grid-cols-[8rem_1fr] gap-y-1">
          <dt className="text-muted">Primary email</dt><dd>{ident.primaryEmail ?? "—"}</dd>
          <dt className="text-muted">Aliases</dt>
          <dd>{ident.aliases.length ? ident.aliases.map((a) => (
            <span key={a} className="mr-2 inline-flex items-center gap-1">{a}{can("identity.aliases.manage") ? <button className="text-xs text-bad hover:underline" onClick={() => act.run("remove_alias", { address: a })} aria-label={`Remove alias ${a}`}>remove</button> : null}</span>
          )) : "None"}</dd>
          <dt className="text-muted">Licences</dt><dd>{ident.licences.length}</dd>
          {ident.missingSince ? (<><dt className="text-muted">Directory</dt><dd className="text-warn">Not seen since {when(ident.missingSince)}</dd></>) : null}
        </dl>
        {act.error ? <Alert>{act.error}</Alert> : null}
        {runId ? <RunFollower runId={runId} onDone={onDone} /> : null}
        <div className="flex flex-wrap gap-2">
          {available.map((a) => <Button key={a.id} size="sm" variant={a.danger ? "danger" : "secondary"} onClick={() => setOpen(a.id)}>{a.label}</Button>)}
          {ident.provider === "m365" && can("mfa.manage") ? <Button size="sm" onClick={() => setMfaOpen(true)}>Reset MFA methods</Button> : null}
        </div>
        {can("identity.aliases.manage") ? (
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void act.run("add_alias", { address }); }}>
            <Input className="max-w-xs" type="email" required placeholder="new.alias@yourdomain.org" value={address} onChange={(e) => setAddress(e.target.value)} aria-label="New alias" />
            <Button size="sm" type="submit" pending={act.pending}>Add alias</Button>
          </form>
        ) : null}
      </CardBody>
      <Dialog open={Boolean(current)} onClose={() => setOpen(null)} title={current?.label ?? ""} footer={<><Button onClick={() => setOpen(null)}>Cancel</Button><Button variant={current?.danger ? "danger" : "primary"} pending={act.pending} disabled={current?.needsReason && reason.trim().length < 3} onClick={() => current && act.run(current.id)}>{current?.label}</Button></>}>
        <p className="text-sm">{current?.hint}</p>
        <Field label={current?.needsReason ? "Reason (required, kept in the audit log)" : "Reason (optional)"}>
          <Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
      </Dialog>
      {mfaOpen ? <MfaDialog ident={ident} onClose={() => setMfaOpen(false)} onRun={(id) => { setRunId(id); setMfaOpen(false); }} /> : null}
    </Card>
  );
}

function MfaDialog({ ident, onClose, onRun }: { ident: Identity; onClose: () => void; onRun: (runId: string) => void }) {
  const { org } = useOrg();
  const methods = useApi<{ id: string; type: string; label: string; removable: boolean }[]>(`/orgs/${org.id}/identities/${ident.id}/auth-methods`);
  const [reason, setReason] = useState("");
  const remove = useAction(async (m: { id: string; type: string }) => {
    const r = await api<{ runId: string }>(`/orgs/${org.id}/identities/${ident.id}/actions`, { method: "POST", body: { action: "remove_auth_method", params: { methodId: m.id, methodPath: m.type }, reason } });
    onRun(r.runId);
  });
  return (
    <Dialog open onClose={onClose} title="Reset MFA methods" footer={<Button onClick={onClose}>Close</Button>}>
      <p className="text-sm">Remove a lost or old sign-in method. Their sessions are ended at the same time. Passwords can&apos;t be removed here.</p>
      <Field label="Reason (required)"><Input value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
      {methods.error ? <Alert>{methods.error.message}</Alert> : null}
      {methods.loading ? <Loading /> : null}
      {remove.error ? <Alert>{remove.error}</Alert> : null}
      <ul className="divide-y divide-line text-sm">
        {methods.data?.map((m) => (
          <li key={m.id} className="flex items-center justify-between py-2">
            <span>{m.label}</span>
            {m.removable ? <Button size="sm" variant="danger" disabled={reason.trim().length < 3} pending={remove.pending} onClick={() => remove.run(m)}>Remove</Button> : <span className="text-xs text-muted">Can&apos;t remove</span>}
          </li>
        ))}
      </ul>
    </Dialog>
  );
}

export default function PersonPage() {
  const { org, can } = useOrg();
  const { personId } = useParams<{ personId: string }>();
  const d = useApi<Detail>(`/orgs/${org.id}/people/${personId}`);
  const [runId, setRunId] = useState<string | null>(null);
  const syncNow = useAction(async (dryRun: boolean) => setRunId((await api<{ runId: string }>(`/orgs/${org.id}/people/${personId}/sync`, { method: "POST", body: { dryRun } })).runId));
  const setStatus = useAction(async (status: string) => {
    await api(`/orgs/${org.id}/people/${personId}`, { method: "PATCH", body: { status } });
    d.reload();
  });
  const unlink = useAction(async (cloudIdentityId: string) => {
    await api(`/orgs/${org.id}/matching/unlink`, { method: "POST", body: { cloudIdentityId, reason: "Unlinked from person page" } });
    d.reload();
  });
  if (!d.data) return d.error ? <Alert>{d.error.message}</Alert> : <Loading />;
  const p = d.data;
  const contact = p.sourceRecords.find((r) => r.recordType === "contact");
  const user = p.sourceRecords.find((r) => r.recordType === "user");
  return (
    <>
      <PageHeader
        title={p.displayName}
        description={<Link className="hover:underline" href={`/orgs/${org.id}/people`}>← People</Link>}
        actions={can("sync.run") ? <><Button pending={syncNow.pending} onClick={() => syncNow.run(true)}>Preview changes</Button><Button variant="primary" pending={syncNow.pending} onClick={() => syncNow.run(false)}>Sync this person</Button></> : null}
      />
      {syncNow.error ? <Alert>{syncNow.error}</Alert> : null}
      {runId ? <RunFollower runId={runId} onDone={d.reload} showLink /> : null}
      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-1">
          <CardHeader title="Source record" description={contact?.missingSince ? `No longer in the source since ${when(contact.missingSince)}` : undefined} />
          <CardBody className="space-y-3 text-sm">
            <dl className="grid grid-cols-[6rem_1fr] gap-y-1">
              <dt className="text-muted">Name</dt><dd>{contact ? `${contact.firstName} ${contact.lastName}` : "—"}</dd>
              <dt className="text-muted">Email</dt><dd className="break-all">{contact?.email ?? "—"}</dd>
              <dt className="text-muted">Login user</dt><dd>{user ? `Yes${user.hasCalendarFeed ? ", has a rota feed" : ""}` : "No"}</dd>
            </dl>
            <div className="flex flex-wrap gap-1">{contact?.tags.map((t) => <Badge key={t.id}>{t.name}</Badge>)}</div>
            <div className="border-t border-line pt-3">
              <Field label="Management" hint={p.status === "unmanaged" ? "StewardSync won't change anything for this person." : p.status === "excluded" ? "Never given accounts, whatever the rules say." : "Rules apply to this person."}>
                <Select value={p.status} disabled={!can("identity.link") || setStatus.pending} onChange={(e) => setStatus.run(e.target.value)}>
                  <option value="managed">Managed</option>
                  <option value="unmanaged">Unmanaged</option>
                  <option value="excluded">Excluded</option>
                </Select>
              </Field>
              {setStatus.error ? <Alert>{setStatus.error}</Alert> : null}
            </div>
          </CardBody>
        </Card>
        <div className="space-y-6 lg:col-span-2">
          {p.cloudIdentities.length === 0 ? <Card><CardBody className="text-sm text-muted">No linked accounts. Link one in the <Link className="text-brand underline" href={`/orgs/${org.id}/matching`}>matching centre</Link>, or let a rule create one.</CardBody></Card> : null}
          {p.cloudIdentities.map((i) => (
            <div key={i.id} className="space-y-2">
              <IdentityCard ident={i} onDone={d.reload} />
              {can("identity.link") ? <button className="text-xs text-muted hover:underline" onClick={() => unlink.run(i.id)}>Unlink {i.username} (stops managing it, changes nothing in {providerName(i.provider)})</button> : null}
            </div>
          ))}
          {unlink.error ? <Alert>{unlink.error}</Alert> : null}
          {p.groups.length ? (
            <Card>
              <CardHeader title="Groups" />
              <CardBody className="flex flex-wrap gap-1">{p.groups.map((g) => <Badge key={`${g.provider}:${g.externalId}`}>{providerName(g.provider)}: {g.name}</Badge>)}</CardBody>
            </Card>
          ) : null}
        </div>
      </div>
      <Card>
        <CardHeader title="History" description="Changes StewardSync has planned or made for this person." />
        <Table>
          <thead><tr><Th>When</Th><Th>Change</Th><Th>Why</Th><Th>Result</Th></tr></thead>
          <tbody>
            {p.changes.map((c) => (
              <tr key={c.id}>
                <Td className="whitespace-nowrap text-muted"><Link className="hover:underline" href={`/orgs/${org.id}/sync/${c.run.id}`}>{ago(c.appliedAt ?? c.run.createdAt)}</Link></Td>
                <Td>{OP_LABELS[c.op] ?? c.op}<span className="block text-xs text-muted">{providerName(c.provider)}</span></Td>
                <Td className="text-muted">{c.reason}{c.error ? <span className="block text-bad">{c.error}</span> : null}</Td>
                <Td><Badge tone={statusTone(c.status)}>{c.run.dryRun ? "preview" : c.status}</Badge></Td>
              </tr>
            ))}
            {p.changes.length === 0 ? <tr><Td colSpan={4} className="text-center text-muted">Nothing yet.</Td></tr> : null}
          </tbody>
        </Table>
      </Card>
    </>
  );
}
