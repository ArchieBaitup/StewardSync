"use client";

import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { PageHeader } from "@/components/page-header";
import { Badge, statusTone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Alert, Loading } from "@/components/ui/feedback";
import { Checkbox, Field, Input, Select } from "@/components/ui/form";
import { Table, Td, Th } from "@/components/ui/table";
import { api } from "@/lib/api";
import { ago } from "@/lib/format";
import { useAction, useApi } from "@/lib/hooks";
import { useOrg } from "@/lib/session";

interface Integrations {
  source: { kind: string; clientId: string; writeEnabled: boolean; health: string; lastCheckedAt: string | null; lastError: string | null; grantedScopes: string[]; accountName: string | null } | null;
  clouds: { kind: "m365" | "google"; tenantRef: string; config: Record<string, string>; features: string[]; health: string; lastCheckedAt: string | null; lastError: string | null }[];
  platform: { m365Available: boolean; m365Permissions: Record<string, string[]>; googleAvailable: boolean; googleServiceAccountClientId: string | null; googleScopes: string[] };
}

const FEATURES: { id: string; label: string; hint: string; m365: boolean; google: boolean }[] = [
  { id: "photos", label: "Profile photos", hint: "Copy photos from the source.", m365: true, google: true },
  { id: "mfa", label: "MFA support tools", hint: "Reset sign-in methods and issue passes.", m365: true, google: true },
  { id: "calendar", label: "Rota calendars", hint: "Import each person's rota into their calendar.", m365: true, google: true },
  { id: "exchange", label: "Exchange aliases and distribution lists", hint: "Needs the Exchange role and certificate set up on the platform.", m365: true, google: false },
  { id: "onedrive", label: "Prepare OneDrive", hint: "Pre-creates OneDrive for new accounts.", m365: true, google: false },
];

function Health({ health, checked, error }: { health: string; checked: string | null; error: string | null }) {
  return (
    <div className="text-sm">
      <Badge tone={statusTone(health)}>{health === "ok" ? "Connected" : health === "unknown" ? "Not tested" : health}</Badge>
      <span className="ml-2 text-xs text-muted">Tested {ago(checked)}</span>
      {error ? <p className="mt-1 text-xs text-bad">{error}</p> : null}
    </div>
  );
}

function IntegrationsPage() {
  const { org, can } = useOrg();
  const sp = useSearchParams();
  const d = useApi<Integrations>(`/orgs/${org.id}/integrations`);
  const manage = can("integrations.manage");
  if (!d.data) return d.error ? <Alert>{d.error.message}</Alert> : <Loading />;
  const m365 = d.data.clouds.find((c) => c.kind === "m365");
  const google = d.data.clouds.find((c) => c.kind === "google");
  const m365Msg = sp.get("m365");
  return (
    <>
      <PageHeader title="Integrations" description="Connect your source system and one or both cloud directories. Credentials are encrypted for this organisation alone and never shown again." />
      {m365Msg ? <M365Result status={m365Msg} /> : null}
      <SourceCard data={d.data} manage={manage} reload={d.reload} />
      {d.data.source ? <SsoReadiness product={d.data.source.kind === "charitysuite" ? "CharitySuite" : "ChurchSuite"} /> : null}
      <Card>
        <CardHeader title="Microsoft 365" description="Uses the StewardSync app. A Global Administrator grants it access once." actions={m365 ? <Health health={m365.health} checked={m365.lastCheckedAt} error={m365.lastError} /> : null} />
        <CardBody className="space-y-4 text-sm">
          {!d.data.platform.m365Available ? <Alert tone="warn">Microsoft 365 isn&apos;t enabled on this platform yet.</Alert> : null}
          {m365 ? <p>Tenant <span className="font-mono">{m365.tenantRef}</span>{m365.config.initialDomain ? <> · {m365.config.initialDomain}</> : null}</p> : null}
          <details>
            <summary className="cursor-pointer text-muted">Permissions requested</summary>
            <ul className="mt-2 list-disc pl-5 text-xs text-muted">{Object.entries(d.data.platform.m365Permissions).map(([k, v]) => <li key={k}><span className="font-medium">{k}:</span> {v.join(", ")}</li>)}</ul>
          </details>
          {manage && d.data.platform.m365Available ? <M365Actions connected={Boolean(m365)} reload={d.reload} /> : null}
          {manage && d.data.platform.m365Available && !m365 ? <ConsentLinks /> : null}
          {m365 && manage ? <FeatureToggles kind="m365" cloud={m365} reload={d.reload} /> : null}
        </CardBody>
      </Card>
      <Card>
        <CardHeader title="Google Workspace" description="Uses domain-wide delegation. A super administrator authorises the StewardSync service account in the Admin console." actions={google ? <Health health={google.health} checked={google.lastCheckedAt} error={google.lastError} /> : null} />
        <CardBody className="space-y-4 text-sm">
          {!d.data.platform.googleAvailable ? <Alert tone="warn">Google Workspace isn&apos;t enabled on this platform yet.</Alert> : (
            <ol className="list-decimal space-y-1 pl-5">
              <li>In the Google Admin console, go to Security → Access and data control → API controls → Manage domain-wide delegation.</li>
              <li>Add client ID <span className="select-all font-mono">{d.data.platform.googleServiceAccountClientId ?? "(not set)"}</span> with these scopes:<pre className="mt-1 select-all whitespace-pre-wrap rounded bg-bg p-2 text-xs">{d.data.platform.googleScopes.join(",")}</pre></li>
              <li>Enter an administrator address below (StewardSync acts as this user) and test.</li>
            </ol>
          )}
          {manage && d.data.platform.googleAvailable ? <GoogleForm current={google} reload={d.reload} /> : null}
          {google && manage ? <FeatureToggles kind="google" cloud={google} reload={d.reload} /> : null}
        </CardBody>
      </Card>
    </>
  );
}

function SourceCard({ data, manage, reload }: { data: Integrations; manage: boolean; reload: () => void }) {
  const { org } = useOrg();
  const s = data.source;
  const [kind, setKind] = useState(s?.kind ?? "charitysuite");
  const [clientId, setClientId] = useState(s?.clientId ?? "");
  const [secret, setSecret] = useState("");
  const [write, setWrite] = useState(s?.writeEnabled ?? false);
  const [result, setResult] = useState<string | null>(null);
  const save = useAction(async () => {
    await api(`/orgs/${org.id}/integrations/source`, { method: "PUT", body: { kind, clientId, writeEnabled: write, ...(secret ? { clientSecret: secret } : {}) } });
    setSecret("");
    const t = await api<{ ok: boolean; error?: string; accountName?: string }>(`/orgs/${org.id}/integrations/source/test`, { method: "POST" });
    setResult(t.ok ? `Connected${t.accountName ? ` to ${t.accountName}` : ""}.` : t.error ?? "Test failed.");
    reload();
  });
  return (
    <Card>
      <CardHeader title="CharitySuite or ChurchSuite" description="Create an API application in your account (Administrator → API) with Address Book and Users read access. Write access is needed for tags and email write-back." actions={s ? <Health health={s.health} checked={s.lastCheckedAt} error={s.lastError} /> : null} />
      <CardBody>
        {manage ? (
          <form className="grid gap-4 md:grid-cols-2" onSubmit={(e) => { e.preventDefault(); void save.run(); }}>
            <Field label="Product"><Select value={kind} onChange={(e) => setKind(e.target.value)}><option value="charitysuite">CharitySuite</option><option value="churchsuite">ChurchSuite</option></Select></Field>
            <Field label="Client ID"><Input required value={clientId} onChange={(e) => setClientId(e.target.value)} autoComplete="off" /></Field>
            <Field label="Client secret" hint={s ? "Leave blank to keep the saved secret." : undefined}><Input type="password" value={secret} onChange={(e) => setSecret(e.target.value)} autoComplete="new-password" required={!s} /></Field>
            <div className="pt-6"><Checkbox label="Allow StewardSync to write" hint="Tags, and the main email of people who get a new account (their old address is kept in a note)." checked={write} onChange={(e) => setWrite(e.target.checked)} /></div>
            <div className="md:col-span-2 flex items-center gap-3">
              <Button type="submit" variant="primary" pending={save.pending}>Save and test</Button>
              {result ? <span className="text-sm">{result}</span> : null}
            </div>
            {save.error ? <div className="md:col-span-2"><Alert>{save.error}</Alert></div> : null}
          </form>
        ) : s ? <p className="text-sm">{s.kind === "charitysuite" ? "CharitySuite" : "ChurchSuite"} · client {s.clientId} · write {s.writeEnabled ? "on" : "off"}</p> : <p className="text-sm text-muted">Not connected.</p>}
      </CardBody>
    </Card>
  );
}

function M365Actions({ connected, reload }: { connected: boolean; reload: () => void }) {
  const { org } = useOrg();
  const [msg, setMsg] = useState<string | null>(null);
  const consent = useAction(async () => {
    const r = await api<{ url: string }>(`/orgs/${org.id}/integrations/m365/consent-url`);
    window.location.href = r.url;
  });
  const test = useAction(async () => {
    const r = await api<{ ok: boolean; error?: string; organisationName?: string }>(`/orgs/${org.id}/integrations/m365/test`, { method: "POST" });
    setMsg(r.ok ? `Connected to ${r.organisationName ?? "your tenant"}.` : r.error ?? "Test failed.");
    reload();
  });
  return (
    <div className="space-y-2">
      <div className="flex gap-2">
        <Button variant={connected ? "secondary" : "primary"} pending={consent.pending} onClick={() => consent.run()}>{connected ? "Grant consent again" : "Connect Microsoft 365"}</Button>
        {connected ? <Button pending={test.pending} onClick={() => test.run()}>Test connection</Button> : null}
      </div>
      {msg ? <p className="text-sm">{msg}</p> : null}
      {consent.error || test.error ? <Alert>{consent.error ?? test.error}</Alert> : null}
    </div>
  );
}

const M365_RESULTS: Record<string, { tone: "ok" | "bad"; text: string }> = {
  connected: { tone: "ok", text: "Microsoft 365 is connected." },
  connected_untested: { tone: "ok", text: "Consent was granted. Microsoft can take a few minutes to finish; test the connection shortly." },
  declined: { tone: "bad", text: "Admin consent wasn't granted, so Microsoft 365 isn't connected." },
  forbidden: { tone: "bad", text: "Only an organisation administrator can connect Microsoft 365." },
  mismatch: { tone: "bad", text: "Consent came back from a different tenant than the account you signed in with, so nothing was connected." },
  taken: { tone: "bad", text: "That Microsoft tenant is already connected to another organisation." },
  conflict: { tone: "bad", text: "This organisation is already connected to a different Microsoft tenant." },
  signin_failed: { tone: "bad", text: "The Microsoft sign-in didn't complete. Please try again." },
  expired: { tone: "bad", text: "That took too long. Please try again." },
};

function M365Result({ status }: { status: string }) {
  const m = M365_RESULTS[status] ?? M365_RESULTS.expired!;
  return <Alert tone={m.tone === "ok" ? "ok" : undefined}>{m.text}</Alert>;
}

interface ConsentLink { id: string; note: string | null; createdAt: string; expiresAt: string; revokedAt: string | null; usedAt: string | null; usedBy: string | null }

/** For organisations whose Microsoft admin isn't a StewardSync user: send them a one-time link. */
function ConsentLinks() {
  const { org } = useOrg();
  const list = useApi<ConsentLink[]>(`/orgs/${org.id}/integrations/m365/consent-links`);
  const [note, setNote] = useState("");
  const [made, setMade] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const create = useAction(async () => {
    const r = await api<{ url: string }>(`/orgs/${org.id}/integrations/m365/consent-links`, { method: "POST", body: { days: 7, ...(note.trim() ? { note: note.trim() } : {}) } });
    setMade(r.url);
    setCopied(false);
    setNote("");
    list.reload();
  });
  const revoke = useAction(async (id: string) => {
    await api(`/orgs/${org.id}/integrations/m365/consent-links/${id}`, { method: "DELETE" });
    list.reload();
  });
  const active = (list.data ?? []).filter((l) => !l.usedAt && !l.revokedAt && new Date(l.expiresAt) > new Date());
  return (
    <div className="rounded-xl border border-line p-4">
      <p className="font-medium">Someone else manages your Microsoft 365?</p>
      <p className="mt-1 text-muted">Send them a one-time link. They sign in with Microsoft, approve StewardSync, and this page connects. They don&apos;t need a StewardSync account. Links expire after 7 days.</p>
      <div className="mt-3 flex flex-wrap items-end gap-2">
        <div className="min-w-56 flex-1"><Field label="Who it's for (optional)"><Input value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Our IT partner" /></Field></div>
        <Button pending={create.pending} onClick={() => create.run()}>Create link</Button>
      </div>
      {made ? (
        <div className="mt-3 rounded-lg bg-subtle p-3">
          <p className="text-xs text-muted">Copy it now. For safety it won&apos;t be shown again.</p>
          <div className="mt-1 flex items-center gap-2">
            <code className="min-w-0 flex-1 truncate font-mono text-xs select-all">{made}</code>
            <Button size="sm" onClick={() => { void navigator.clipboard.writeText(made).then(() => setCopied(true)); }}>{copied ? "Copied" : "Copy"}</Button>
          </div>
        </div>
      ) : null}
      {create.error || revoke.error ? <div className="mt-3"><Alert>{create.error ?? revoke.error}</Alert></div> : null}
      {active.length ? (
        <ul className="mt-3 divide-y divide-line text-xs">
          {active.map((l) => (
            <li key={l.id} className="flex items-center gap-2 py-2">
              <span className="flex-1">{l.note ?? "Consent link"} <span className="text-muted">· expires {new Date(l.expiresAt).toLocaleDateString("en-GB")}</span></span>
              <Button size="sm" variant="ghost" pending={revoke.pending} onClick={() => revoke.run(l.id)}>Withdraw</Button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function GoogleForm({ current, reload }: { current: Integrations["clouds"][number] | undefined; reload: () => void }) {
  const { org } = useOrg();
  const [adminEmail, setAdmin] = useState(current?.config.adminEmail ?? "");
  const [domain, setDomain] = useState(current?.config.domain ?? "");
  const [customerId, setCustomer] = useState(current?.tenantRef ?? "my_customer");
  const [msg, setMsg] = useState<string | null>(null);
  const save = useAction(async () => {
    await api(`/orgs/${org.id}/integrations/google`, { method: "PUT", body: { adminEmail, domain, customerId } });
    const r = await api<{ ok: boolean; error?: string }>(`/orgs/${org.id}/integrations/google/test`, { method: "POST" });
    setMsg(r.ok ? "Connected." : r.error ?? "Test failed.");
    reload();
  });
  return (
    <form className="grid gap-4 md:grid-cols-3" onSubmit={(e) => { e.preventDefault(); void save.run(); }}>
      <Field label="Administrator email"><Input type="email" required value={adminEmail} onChange={(e) => setAdmin(e.target.value)} /></Field>
      <Field label="Primary domain"><Input required value={domain} onChange={(e) => setDomain(e.target.value)} placeholder="example.org" /></Field>
      <Field label="Customer ID" hint="Usually leave as my_customer."><Input value={customerId} onChange={(e) => setCustomer(e.target.value)} /></Field>
      <div className="md:col-span-3 flex items-center gap-3"><Button type="submit" variant="primary" pending={save.pending}>Save and test</Button>{msg ? <span className="text-sm">{msg}</span> : null}</div>
      {save.error ? <div className="md:col-span-3"><Alert>{save.error}</Alert></div> : null}
    </form>
  );
}

function FeatureToggles({ kind, cloud, reload }: { kind: "m365" | "google"; cloud: Integrations["clouds"][number]; reload: () => void }) {
  const { org } = useOrg();
  const [features, setFeatures] = useState<string[]>(cloud.features);
  const [usage, setUsage] = useState(cloud.config.defaultUsageLocation ?? "GB");
  const [spo, setSpo] = useState(cloud.config.sharepointAdminUrl ?? "");
  const save = useAction(async () => {
    await api(`/orgs/${org.id}/integrations/${kind}`, { method: "PATCH", body: { features, ...(kind === "m365" ? { defaultUsageLocation: usage, sharepointAdminUrl: spo || null } : {}) } });
    reload();
  });
  return (
    <div className="space-y-3 border-t border-line pt-4">
      <p className="font-medium">Optional features</p>
      <div className="grid gap-2 md:grid-cols-2">
        {FEATURES.filter((f) => f[kind]).map((f) => <Checkbox key={f.id} label={f.label} hint={f.hint} checked={features.includes(f.id)} onChange={(e) => setFeatures(e.target.checked ? [...features, f.id] : features.filter((x) => x !== f.id))} />)}
      </div>
      {kind === "m365" ? (
        <div className="grid gap-4 md:grid-cols-2">
          <Field label="Usage location for new accounts" hint="Two-letter country code, needed for licences."><Input value={usage} onChange={(e) => setUsage(e.target.value.toUpperCase())} maxLength={2} /></Field>
          <Field label="SharePoint admin URL" hint="For OneDrive preparation, e.g. https://contoso-admin.sharepoint.com"><Input value={spo} onChange={(e) => setSpo(e.target.value)} /></Field>
        </div>
      ) : null}
      {save.error ? <Alert>{save.error}</Alert> : null}
      <Button size="sm" pending={save.pending} onClick={() => save.run()}>Save features</Button>
    </div>
  );
}

interface SsoRow { name: string; personId: string | null; sourceEmail: string | null; cloudEmail: string | null; provider: string | null; status: string }
const SSO_LABEL: Record<string, { label: string; tone: "ok" | "warn" | "bad" | "neutral" }> = {
  ready: { label: "Ready", tone: "ok" },
  email_mismatch: { label: "Email differs", tone: "warn" },
  no_cloud_account: { label: "No organisation account", tone: "neutral" },
  not_linked: { label: "Not matched", tone: "neutral" },
};

/** Which source logins can switch to Microsoft or Google sign-in. */
function SsoReadiness({ product }: { product: string }) {
  const { org } = useOrg();
  const [open, setOpen] = useState(false);
  const r = useApi<{ summary: Record<string, number>; rows: SsoRow[] }>(open ? `/orgs/${org.id}/reports/sso-readiness` : null);
  return (
    <Card>
      <CardHeader title={`${product} single sign-on readiness`} description={`${product} matches a Microsoft or Google sign-in to a login by email, and SSO is turned on per person in ${product} itself. People marked Ready have a login email that matches their organisation account.`} actions={<Button size="sm" onClick={() => (open ? r.reload() : setOpen(true))}>{open ? "Refresh" : "Show report"}</Button>} />
      {open ? (
        <CardBody className="space-y-3">
          {r.error ? <Alert>{r.error.message}</Alert> : null}
          {!r.data ? <Loading /> : r.data.rows.length === 0 ? <p className="text-sm text-muted">No {product} logins found yet. Run a sync first.</p> : (
            <>
              <p className="flex flex-wrap gap-2 text-sm">{Object.entries(r.data.summary).map(([k, n]) => <Badge key={k} tone={SSO_LABEL[k]?.tone ?? "neutral"}>{SSO_LABEL[k]?.label ?? k}: {n}</Badge>)}</p>
              <Table>
                <thead><tr><Th>Person</Th><Th>{product} login email</Th><Th>Organisation account</Th><Th>Status</Th></tr></thead>
                <tbody>
                  {r.data.rows.map((x, i) => (
                    <tr key={i}>
                      <Td>{x.personId ? <a className="text-brand hover:underline" href={`/orgs/${org.id}/people/${x.personId}`}>{x.name}</a> : x.name}</Td>
                      <Td>{x.sourceEmail ?? "—"}</Td>
                      <Td>{x.cloudEmail ?? "—"}</Td>
                      <Td><Badge tone={SSO_LABEL[x.status]?.tone ?? "neutral"}>{SSO_LABEL[x.status]?.label ?? x.status}</Badge></Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </>
          )}
        </CardBody>
      ) : null}
    </Card>
  );
}

export default function Page() {
  return <Suspense fallback={<Loading />}><IntegrationsPage /></Suspense>;
}
