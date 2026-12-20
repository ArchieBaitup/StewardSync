"use client";

import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { Badge, statusTone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Alert, Loading } from "@/components/ui/feedback";
import { api } from "@/lib/api";
import { ago, providerName } from "@/lib/format";
import { useAction, useApi } from "@/lib/hooks";
import { useOrg } from "@/lib/session";

interface Dash {
  people: number;
  managedAccounts: number;
  identities: number;
  linkedIdentities: number;
  pendingSuggestions: number;
  pendingApprovals: number;
  failedChanges7d: number;
  pendingCredentials: number;
  lastRuns: { id: string; status: string; trigger: string; dryRun: boolean; createdAt: string; finishedAt: string | null; stats: Record<string, unknown>; error: string | null }[];
  connections: { source: { kind: string; health: string; lastCheckedAt: string | null; lastError: string | null } | null; clouds: { kind: string; health: string; lastCheckedAt: string | null; lastError: string | null }[] };
}

function Stat({ label, value, href, tone }: { label: string; value: number; href?: string; tone?: "warn" | "bad" }) {
  const flagged = Boolean(value) && Boolean(tone);
  const body = (
    <Card className="group relative h-full overflow-hidden p-5 transition-[border-color,transform] hover:-translate-y-0.5 hover:border-brand/40 motion-reduce:hover:translate-y-0">
      <p className="text-[13px] font-medium text-muted">{label}</p>
      <p className={`mt-2 font-display text-[32px] font-extrabold leading-none tabular-nums ${flagged ? (tone === "bad" ? "text-bad" : "text-warn") : ""}`}>{value.toLocaleString("en-GB")}</p>
      {flagged ? <span className={`absolute right-4 top-4 size-2 rounded-full ${tone === "bad" ? "bg-bad" : "bg-accent"}`} aria-hidden /> : null}
      {href ? <span className="absolute bottom-4 right-4 text-xs font-semibold text-brand opacity-0 transition-opacity group-hover:opacity-100">View →</span> : null}
    </Card>
  );
  return href ? <Link href={href} className="block rounded-card">{body}</Link> : body;
}

export default function Dashboard() {
  const { org, can } = useOrg();
  const d = useApi<Dash>(`/orgs/${org.id}/dashboard`);
  const sync = useAction(async () => {
    await api(`/orgs/${org.id}/runs`, { method: "POST", body: {} });
    d.reload();
  });
  if (!d.data) return d.error ? <Alert>{d.error.message}</Alert> : <Loading />;
  const x = d.data;
  const base = `/orgs/${org.id}`;
  const setupNeeded = !x.connections.source || x.connections.clouds.length === 0;
  return (
    <>
      <PageHeader title="Dashboard" description="What StewardSync manages for this organisation, and anything that needs attention." actions={can("sync.run") ? <Button variant="primary" pending={sync.pending} onClick={() => sync.run()}>Sync now</Button> : null} />
      {sync.error ? <Alert>{sync.error}</Alert> : null}
      {setupNeeded ? (
        <Alert tone="info">
          Finish setting up: connect your {x.connections.source ? "" : "CharitySuite or ChurchSuite account"}{!x.connections.source && x.connections.clouds.length === 0 ? " and " : ""}{x.connections.clouds.length === 0 ? "Microsoft 365 or Google Workspace" : ""} on the <Link className="underline" href={`${base}/integrations`}>Integrations</Link> page.
        </Alert>
      ) : null}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="People" value={x.people} href={`${base}/people`} />
        <Stat label="Accounts managed" value={x.managedAccounts} />
        <Stat label="Accounts linked to people" value={x.linkedIdentities} />
        <Stat label="Accounts in the directory" value={x.identities} />
        <Stat label="Matches to review" value={x.pendingSuggestions} href={`${base}/matching`} tone="warn" />
        <Stat label="Approvals waiting" value={x.pendingApprovals} href={`${base}/sync`} tone="warn" />
        <Stat label="Failed changes (7 days)" value={x.failedChanges7d} href={`${base}/sync`} tone="bad" />
        <Stat label="Credentials to hand over" value={x.pendingCredentials} href={`${base}/credentials`} tone="warn" />
      </div>
      <div className="grid gap-6 md:grid-cols-2">
        <Card>
          <CardHeader title="Connections" />
          <CardBody className="space-y-3 text-sm">
            {[...(x.connections.source ? [{ ...x.connections.source, label: x.connections.source.kind === "charitysuite" ? "CharitySuite" : "ChurchSuite" }] : []), ...x.connections.clouds.map((c) => ({ ...c, label: providerName(c.kind) }))].map((c) => (
              <div key={c.label} className="flex items-start justify-between gap-3">
                <div>
                  <p className="font-medium">{c.label}</p>
                  <p className="text-xs text-muted">Checked {ago(c.lastCheckedAt)}</p>
                  {c.lastError ? <p className="mt-1 text-xs text-bad">{c.lastError}</p> : null}
                </div>
                <Badge tone={statusTone(c.health)}>{c.health === "ok" ? "Healthy" : c.health}</Badge>
              </div>
            ))}
            {!x.connections.source && x.connections.clouds.length === 0 ? <p className="text-muted">Nothing connected yet.</p> : null}
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Recent syncs" actions={<Link className="text-sm text-brand hover:underline" href={`${base}/sync`}>All runs</Link>} />
          <CardBody className="space-y-3 text-sm">
            {x.lastRuns.length === 0 ? <p className="text-muted">No syncs yet.</p> : null}
            {x.lastRuns.map((r) => (
              <Link key={r.id} href={`${base}/sync/${r.id}`} className="flex items-center justify-between gap-3 hover:underline">
                <span>
                  {ago(r.createdAt)} · {r.trigger}
                  {r.dryRun ? " · dry run" : ""}
                </span>
                <Badge tone={statusTone(r.status)}>{r.status.replace("_", " ")}</Badge>
              </Link>
            ))}
          </CardBody>
        </Card>
      </div>
    </>
  );
}
