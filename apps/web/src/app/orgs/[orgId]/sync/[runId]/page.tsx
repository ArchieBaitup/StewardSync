"use client";

import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { PageHeader } from "@/components/page-header";
import { Badge, statusTone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody } from "@/components/ui/card";
import { Alert, Loading } from "@/components/ui/feedback";
import { Select } from "@/components/ui/form";
import { Table, Td, Th } from "@/components/ui/table";
import { api } from "@/lib/api";
import { OP_LABELS, providerName, when } from "@/lib/format";
import { useAction, usePoll } from "@/lib/hooks";
import { useOrg } from "@/lib/session";

interface Detail {
  run: { id: string; kind: string; status: string; dryRun: boolean; trigger: string; createdAt: string; finishedAt: string | null; error: string | null; stats: { warnings?: string[]; heldReason?: string | null; eligible?: number } };
  counts: Record<string, number>;
  items: { id: string; seq: number; op: string; provider: string; personId: string | null; reason: string; status: string; error: string | null; destructive: boolean; target: Record<string, unknown> }[];
}

function RunPage() {
  const { org, can } = useOrg();
  const { runId } = useParams<{ runId: string }>();
  const sp = useSearchParams();
  const [status, setStatus] = useState(sp.get("status") ?? "");
  const d = usePoll<Detail>(`/orgs/${org.id}/runs/${runId}${status ? `?status=${status}` : ""}`, (x) => !["queued", "running"].includes(x.run.status), 3000);
  const retry = useAction(async (id: string) => {
    await api(`/orgs/${org.id}/changes/${id}/retry`, { method: "POST" });
  });
  if (!d.data) return d.error ? <Alert>{d.error.message}</Alert> : <Loading />;
  const { run, counts, items } = d.data;
  return (
    <>
      <PageHeader title={`${run.kind === "action" ? "Portal action" : run.dryRun ? "Dry run" : "Sync"} · ${when(run.createdAt)}`} description={<Link className="hover:underline" href={`/orgs/${org.id}/sync`}>← Sync centre</Link>} actions={<Badge tone={statusTone(run.status)}>{run.status.replace("_", " ")}</Badge>} />
      {run.error ? <Alert>{run.error}</Alert> : null}
      {run.stats.heldReason ? <Alert tone="warn">{run.stats.heldReason}</Alert> : null}
      {run.stats.warnings?.map((w, i) => <Alert key={i} tone="warn">{w}</Alert>)}
      {retry.error ? <Alert>{retry.error}</Alert> : null}
      <Card>
        <CardBody className="flex flex-wrap items-center gap-4 text-sm">
          {Object.entries(counts).map(([k, v]) => <span key={k}><Badge tone={statusTone(k)}>{k}</Badge> <span className="tabular-nums">{v}</span></span>)}
          {run.stats.eligible != null ? <span className="text-muted">{run.stats.eligible} people eligible</span> : null}
          <span className="flex-1" />
          <Select className="w-auto" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Filter">
            <option value="">All changes</option><option value="planned">Planned</option><option value="held">Held</option><option value="applied">Applied</option><option value="failed">Failed</option><option value="skipped">Skipped</option>
          </Select>
        </CardBody>
        <Table>
          <thead><tr><Th>#</Th><Th>Change</Th><Th>Why</Th><Th>Status</Th><Th /></tr></thead>
          <tbody>
            {items.map((i) => (
              <tr key={i.id}>
                <Td className="tabular-nums text-muted">{i.seq + 1}</Td>
                <Td>{OP_LABELS[i.op] ?? i.op.replace("action.", "")}{i.destructive ? <Badge tone="warn" className="ml-2">removes access</Badge> : null}<span className="block text-xs text-muted">{providerName(i.provider)}{typeof i.target.username === "string" ? ` · ${i.target.username}` : ""}</span></Td>
                <Td className="text-muted">{i.personId ? <Link className="hover:underline" href={`/orgs/${org.id}/people/${i.personId}`}>{i.reason}</Link> : i.reason}{i.error ? <span className="block text-bad">{i.error}</span> : null}</Td>
                <Td><Badge tone={statusTone(i.status)}>{run.dryRun ? "preview" : i.status}</Badge></Td>
                <Td>{i.status === "failed" && can("sync.run") ? <Button size="sm" pending={retry.pending} onClick={() => retry.run(i.id)}>Retry</Button> : null}</Td>
              </tr>
            ))}
            {items.length === 0 ? <tr><Td colSpan={5} className="text-center text-muted">{["queued", "running"].includes(run.status) ? "Working…" : "No changes. Everything already matches."}</Td></tr> : null}
          </tbody>
        </Table>
      </Card>
    </>
  );
}

export default function Page() {
  return <Suspense fallback={<Loading />}><RunPage /></Suspense>;
}
