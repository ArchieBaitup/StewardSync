"use client";

import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { Badge, statusTone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Alert, Empty, Loading } from "@/components/ui/feedback";
import { Table, Td, Th } from "@/components/ui/table";
import { api } from "@/lib/api";
import { ago, when } from "@/lib/format";
import { useAction, useApi } from "@/lib/hooks";
import { useOrg } from "@/lib/session";

interface Run { id: string; kind: string; trigger: string; dryRun: boolean; status: string; createdAt: string; finishedAt: string | null; error: string | null; stats: Record<string, unknown>; _count: { items: number } }
interface Approval { id: string; runId: string | null; kind: string; status: string; requestedAt: string; summary: { reason?: string; items?: number; people?: number; sample?: string[] } }

export default function SyncCentre() {
  const { org, can } = useOrg();
  const runs = useApi<Run[]>(`/orgs/${org.id}/runs?take=50`);
  const approvals = useApi<Approval[]>(`/orgs/${org.id}/approvals`);
  const start = useAction(async (dryRun: boolean) => {
    await api(`/orgs/${org.id}/runs`, { method: "POST", body: { dryRun } });
    runs.reload();
  });
  const decide = useAction(async (id: string, approve: boolean) => {
    await api(`/orgs/${org.id}/approvals/${id}/decide`, { method: "POST", body: { approve } });
    approvals.reload();
    runs.reload();
  });
  return (
    <>
      <PageHeader
        title="Sync centre"
        description="Syncs run on your schedule (twice a day by default) and whenever you start one. A dry run shows what would change without changing anything."
        actions={can("sync.run") ? <><Button pending={start.pending} onClick={() => start.run(true)}>Dry run</Button><Button variant="primary" pending={start.pending} onClick={() => start.run(false)}>Sync now</Button><Button variant="ghost" onClick={runs.reload}>Refresh</Button></> : null}
      />
      {start.error ? <Alert>{start.error}</Alert> : null}
      {approvals.data?.length ? (
        <Card className="border-warn/40">
          <CardHeader title="Waiting for approval" description="Nothing in these syncs has happened yet. Approve or reject everything here, or open a sync to choose change by change." />
          <CardBody className="space-y-4">
            {decide.error ? <Alert>{decide.error}</Alert> : null}
            {approvals.data.map((a) => (
              <div key={a.id} className="rounded-md border border-line p-4 text-sm">
                <p className="font-medium">{a.kind === "every_change" ? "A sync is ready for review" : a.summary.reason}</p>
                <p className="mt-1 text-muted">{a.summary.items ?? 0} change(s){a.summary.people ? ` for ${a.summary.people} people` : ""} · requested {ago(a.requestedAt)}</p>
                {a.summary.sample?.length ? <ul className="mt-2 list-disc pl-5 text-muted">{a.summary.sample.slice(0, 8).map((s, i) => <li key={i}>{s}</li>)}</ul> : null}
                <div className="mt-3 flex gap-2">
                  {a.runId ? <Link className="text-brand hover:underline" href={`/orgs/${org.id}/sync/${a.runId}?status=held`}>{a.kind === "every_change" ? "Review and choose" : "Review every change"}</Link> : null}
                  <span className="flex-1" />
                  {can("approvals.decide") ? <><Button size="sm" onClick={() => decide.run(a.id, false)}>{a.kind === "every_change" ? "Reject all" : "Reject"}</Button><Button size="sm" variant="primary" onClick={() => decide.run(a.id, true)}>{a.kind === "every_change" ? "Approve all" : "Approve and apply"}</Button></> : <span className="text-muted">An administrator needs to approve this.</span>}
                </div>
              </div>
            ))}
          </CardBody>
        </Card>
      ) : null}
      <Card>
        <CardHeader title="Runs" />
        {runs.loading && !runs.data ? <Loading /> : null}
        {runs.data?.length === 0 ? <Empty title="No runs yet" /> : null}
        {runs.data?.length ? (
          <Table>
            <thead><tr><Th>Started</Th><Th>Type</Th><Th>Changes</Th><Th>Status</Th></tr></thead>
            <tbody>
              {runs.data.map((r) => (
                <tr key={r.id} className="hover:bg-bg">
                  <Td><Link className="text-brand hover:underline" href={`/orgs/${org.id}/sync/${r.id}`}>{when(r.createdAt)}</Link></Td>
                  <Td>{r.kind === "action" ? "Portal action" : r.dryRun ? "Dry run" : "Sync"} <span className="text-muted">· {r.trigger}</span></Td>
                  <Td className="tabular-nums">{r._count.items}</Td>
                  <Td><Badge tone={statusTone(r.status)}>{r.status.replace("_", " ")}</Badge>{r.error ? <span className="block text-xs text-bad">{r.error}</span> : null}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        ) : null}
      </Card>
    </>
  );
}
