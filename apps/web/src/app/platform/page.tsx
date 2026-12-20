"use client";

import Link from "next/link";
import { useState } from "react";
import { Logo } from "@/components/logo";
import { PageHeader } from "@/components/page-header";
import { Badge, statusTone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Alert, Loading } from "@/components/ui/feedback";
import { Field, Input, Select } from "@/components/ui/form";
import { Table, Td, Th } from "@/components/ui/table";
import { api } from "@/lib/api";
import { ago } from "@/lib/format";
import { useAction, useApi } from "@/lib/hooks";

interface OrgRow { id: string; name: string; slug: string; status: string; people: number; cloudIdentities: number; lastRunStatus: string | null; lastRunAt: string | null; failedRuns7d: number; sourceHealth: string | null; pendingApprovals: number }

export default function Platform() {
  const list = useApi<OrgRow[]>("/platform/organisations");
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [adminEmail, setAdmin] = useState("");
  const [idp, setIdp] = useState("entra");
  const create = useAction(async () => {
    await api("/platform/organisations", { method: "POST", body: { name, slug, adminEmail, idp } });
    setName("");
    setSlug("");
    setAdmin("");
    list.reload();
  });
  const [pending, setPending] = useState<{ id: string; name: string; to: string } | null>(null);
  const [reason, setReason] = useState("");
  const [link, setLink] = useState<{ name: string; url: string } | null>(null);
  const makeLink = useAction(async (o: OrgRow) => {
    const res = await api<{ url: string }>(`/platform/organisations/${o.id}/m365-consent-link`, { method: "POST", body: { days: 14 } });
    setLink({ name: o.name, url: res.url });
  });
  const status = useAction(async () => {
    if (!pending || !reason.trim()) return;
    await api(`/platform/organisations/${pending.id}/status`, { method: "POST", body: { status: pending.to, reason: reason.trim() } });
    setPending(null);
    setReason("");
    list.reload();
  });
  return (
    <main className="mx-auto max-w-6xl space-y-6 px-4 py-10">
      <Logo markClassName="size-9" />
      <PageHeader title="Platform console" description="Health across organisations. No personal data is shown here; open an organisation only through its support access." actions={<Link className="text-sm text-brand hover:underline" href="/">← Home</Link>} />
      {list.error ? <Alert>{list.error.message}</Alert> : null}
      {status.error ? <Alert>{status.error}</Alert> : null}
      {makeLink.error ? <Alert>{makeLink.error}</Alert> : null}
      {link ? (
        <Alert tone="info">
          Microsoft 365 consent link for {link.name} (one use, 14 days). Send it to their Microsoft 365 administrator. It won&apos;t be shown again:
          <code className="mt-1 block break-all font-mono text-xs select-all">{link.url}</code>
        </Alert>
      ) : null}
      <Card>
        {list.loading && !list.data ? <Loading /> : null}
        <Table>
          <thead><tr><Th>Organisation</Th><Th>People</Th><Th>Accounts</Th><Th>Last sync</Th><Th>Failed (7d)</Th><Th>Approvals</Th><Th>Status</Th><Th /></tr></thead>
          <tbody>
            {list.data?.map((o) => (
              <tr key={o.id}>
                <Td className="font-medium">{o.name}<span className="block text-xs text-muted">{o.slug}{o.sourceHealth ? ` · source ${o.sourceHealth}` : ""}</span></Td>
                <Td className="tabular-nums">{o.people}</Td>
                <Td className="tabular-nums">{o.cloudIdentities}</Td>
                <Td>{o.lastRunStatus ? <Badge tone={statusTone(o.lastRunStatus)}>{o.lastRunStatus}</Badge> : "—"}<span className="block text-xs text-muted">{ago(o.lastRunAt)}</span></Td>
                <Td className={o.failedRuns7d ? "text-bad" : ""}>{o.failedRuns7d}</Td>
                <Td>{o.pendingApprovals}</Td>
                <Td><Badge tone={statusTone(o.status)}>{o.status}</Badge></Td>
                <Td className="whitespace-nowrap text-right">{o.status === "active" ? <Button size="sm" variant="ghost" pending={makeLink.pending} onClick={() => makeLink.run(o)}>Microsoft link</Button> : null} {o.status === "active" ? <Button size="sm" onClick={() => setPending({ id: o.id, name: o.name, to: "suspended" })}>Suspend</Button> : <Button size="sm" onClick={() => setPending({ id: o.id, name: o.name, to: "active" })}>Reactivate</Button>}</Td>
              </tr>
            ))}
          </tbody>
        </Table>
      </Card>
      {pending ? (
        <Card>
          <CardHeader title={`${pending.to === "suspended" ? "Suspend" : "Reactivate"} ${pending.name}`} description={pending.to === "suspended" ? "Suspending stops all syncs and actions and blocks sign-in for this organisation. Nothing is deleted." : "Reactivating lets the organisation sign in and sync again."} />
          <CardBody className="flex flex-wrap items-end gap-3">
            <div className="min-w-72 flex-1"><Field label="Reason (recorded in the audit log)"><Input value={reason} onChange={(e) => setReason(e.target.value)} /></Field></div>
            <Button variant={pending.to === "suspended" ? "danger" : "primary"} disabled={!reason.trim()} pending={status.pending} onClick={() => status.run()}>Confirm</Button>
            <Button onClick={() => { setPending(null); setReason(""); }}>Cancel</Button>
          </CardBody>
        </Card>
      ) : null}
      <Card>
        <CardHeader title="Onboard an organisation" description="Creates the organisation and invites its first administrator." />
        <CardBody className="grid gap-4 md:grid-cols-4">
          <Field label="Name"><Input value={name} onChange={(e) => { setName(e.target.value); setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60)); }} /></Field>
          <Field label="Short name (URL)"><Input value={slug} onChange={(e) => setSlug(e.target.value)} /></Field>
          <Field label="Administrator email"><Input type="email" value={adminEmail} onChange={(e) => setAdmin(e.target.value)} /></Field>
          <Field label="Signs in with"><Select value={idp} onChange={(e) => setIdp(e.target.value)}><option value="entra">Microsoft</option><option value="google">Google</option></Select></Field>
          <div className="md:col-span-4"><Button variant="primary" disabled={!name || !slug || !adminEmail} pending={create.pending} onClick={() => create.run()}>Create and invite</Button></div>
          {create.error ? <div className="md:col-span-4"><Alert>{create.error}</Alert></div> : null}
        </CardBody>
      </Card>
    </main>
  );
}
