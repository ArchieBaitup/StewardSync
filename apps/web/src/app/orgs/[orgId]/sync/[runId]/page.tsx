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
  const d = usePoll<Detail>(`/orgs/${org.id}/runs/${runId}${status ? `?status=${status}` : ""}`, (x) => !["queued", "running"].includes(x.run.status) && !(x.run.status === "awaiting_approval" && (x.counts.planned ?? 0) > 0), 3000);
  const retry = useAction(async (id: string) => {
    await api(`/orgs/${org.id}/changes/${id}/retry`, { method: "POST" });
  });
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const decide = useAction(async (approve: boolean, ids: string[] | "all") => {
    await api(`/orgs/${org.id}/runs/${runId}/changes/decide`, { method: "POST", body: ids === "all" ? { all: true, approve } : { itemIds: ids, approve } });
    setPicked(new Set());
    d.reload();
  });
  if (!d.data) return d.error ? <Alert>{d.error.message}</Alert> : <Loading />;
  const { run, counts, items } = d.data;
  const waiting = run.status === "awaiting_approval" && can("approvals.decide");
  const heldHere = items.filter((i) => i.status === "held");
  const toggle = (id: string) => setPicked((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const allPicked = heldHere.length > 0 && heldHere.every((i) => picked.has(i.id));
  return (
    <>
      <PageHeader title={`${run.kind === "action" ? "Portal action" : run.dryRun ? "Dry run" : "Sync"} · ${when(run.createdAt)}`} description={<Link className="hover:underline" href={`/orgs/${org.id}/sync`}>← Sync centre</Link>} actions={<Badge tone={statusTone(run.status)}>{run.status.replace("_", " ")}</Badge>} />
      {run.error ? <Alert>{run.error}</Alert> : null}
      {run.stats.heldReason && run.status === "awaiting_approval" ? <Alert tone="warn">{run.stats.heldReason}</Alert> : null}
      {decide.error ? <Alert>{decide.error}</Alert> : null}
      {waiting && (counts.held ?? 0) > 0 ? (
        <Card>
          <CardBody className="flex flex-wrap items-center gap-3">
            <div className="flex-1 min-w-48">
              <p className="font-medium">{counts.held} {counts.held === 1 ? "change is" : "changes are"} waiting for you</p>
              <p className="text-sm text-muted">Nothing below has happened yet. Tick changes to decide them together, or decide the lot.</p>
            </div>
            {picked.size ? (
              <>
                <Button pending={decide.pending} onClick={() => decide.run(false, [...picked])}>Reject {picked.size}</Button>
                <Button variant="primary" pending={decide.pending} onClick={() => decide.run(true, [...picked])}>Approve {picked.size}</Button>
              </>
            ) : (
              <>
                <Button pending={decide.pending} onClick={() => decide.run(false, "all")}>Reject all</Button>
                <Button variant="primary" pending={decide.pending} onClick={() => decide.run(true, "all")}>Approve all</Button>
              </>
            )}
          </CardBody>
        </Card>
      ) : null}
      {run.stats.warnings?.map((w, i) => <Alert key={i} tone="warn">{w}</Alert>)}
      {retry.error ? <Alert>{retry.error}</Alert> : null}
      <Card>
        <CardBody className="flex flex-wrap items-center gap-4 text-sm">
          {Object.entries(counts).map(([k, v]) => <span key={k}><Badge tone={statusTone(k)}>{k === "held" ? "waiting" : k}</Badge> <span className="tabular-nums">{v}</span></span>)}
          {run.stats.eligible != null ? <span className="text-muted">{run.stats.eligible} people eligible</span> : null}
          <span className="flex-1" />
          <Select className="w-auto" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Filter">
            <option value="">All changes</option><option value="planned">Planned</option><option value="held">Waiting for approval</option><option value="applied">Applied</option><option value="failed">Failed</option><option value="skipped">Skipped</option>
          </Select>
        </CardBody>
        <Table>
          <thead><tr>{waiting ? <Th className="w-8"><input type="checkbox" aria-label="Select all waiting changes" className="size-4 accent-brand" checked={allPicked} onChange={() => setPicked(allPicked ? new Set() : new Set(heldHere.map((i) => i.id)))} /></Th> : null}<Th>#</Th><Th>Change</Th><Th>Why</Th><Th>Status</Th><Th /></tr></thead>
          <tbody>
            {items.map((i) => (
              <tr key={i.id} className={picked.has(i.id) ? "bg-subtle" : undefined}>
                {waiting ? <Td>{i.status === "held" ? <input type="checkbox" aria-label={`Select change ${i.seq + 1}`} className="size-4 accent-brand" checked={picked.has(i.id)} onChange={() => toggle(i.id)} /> : null}</Td> : null}
                <Td className="tabular-nums text-muted">{i.seq + 1}</Td>
                <Td>{OP_LABELS[i.op] ?? i.op.replace("action.", "")}{i.destructive ? <Badge tone="warn" className="ml-2">removes access</Badge> : null}<span className="block text-xs text-muted">{providerName(i.provider)}{typeof i.target.username === "string" ? ` · ${i.target.username}` : ""}</span></Td>
                <Td className="text-muted">{i.personId ? <Link className="hover:underline" href={`/orgs/${org.id}/people/${i.personId}`}>{i.reason}</Link> : i.reason}{i.error ? <span className="block text-bad">{i.error}</span> : null}</Td>
                <Td><Badge tone={statusTone(i.status)}>{run.dryRun ? "preview" : i.status === "held" ? "waiting" : i.status}</Badge></Td>
                <Td className="whitespace-nowrap">{waiting && i.status === "held" ? <span className="flex gap-1"><Button size="sm" variant="ghost" pending={decide.pending} onClick={() => decide.run(false, [i.id])}>Reject</Button><Button size="sm" pending={decide.pending} onClick={() => decide.run(true, [i.id])}>Approve</Button></span> : null}{i.status === "failed" && can("sync.run") ? <Button size="sm" pending={retry.pending} onClick={() => retry.run(i.id)}>Retry</Button> : null}</Td>
              </tr>
            ))}
            {items.length === 0 ? <tr><Td colSpan={waiting ? 6 : 5} className="text-center text-muted">{["queued", "running"].includes(run.status) ? "Working…" : "No changes. Everything already matches."}</Td></tr> : null}
          </tbody>
        </Table>
      </Card>
    </>
  );
}

export default function Page() {
  return <Suspense fallback={<Loading />}><RunPage /></Suspense>;
}
