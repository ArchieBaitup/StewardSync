"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
import { Alert } from "@/components/ui/feedback";
import { usePoll } from "@/lib/hooks";
import { useOrg } from "@/lib/session";

interface RunDetail {
  run: { id: string; status: string; error: string | null; dryRun: boolean; kind: string };
  counts: Record<string, number>;
  items: { status: string; error: string | null; op: string }[];
}

const finished = (d: RunDetail) => !["queued", "running"].includes(d.run.status);

/** Shows a queued run's progress and result. Background work usually takes seconds. */
export function RunFollower({ runId, onDone, showLink }: { runId: string; onDone?: () => void; showLink?: boolean }) {
  const { org } = useOrg();
  const { data } = usePoll<RunDetail>(`/orgs/${org.id}/runs/${runId}`, finished);
  const notified = useRef(false);
  useEffect(() => {
    if (data && finished(data) && !notified.current) {
      notified.current = true;
      onDone?.();
    }
  }, [data, onDone]);
  const link = showLink ? <> <Link className="underline" href={`/orgs/${org.id}/sync/${runId}`}>See details</Link></> : null;
  if (!data || !finished(data)) return <Alert tone="info">Working on it…</Alert>;
  const r = data.run;
  const failed = data.items.find((i) => i.status === "failed");
  if (r.status === "failed") return <Alert>{failed?.error ?? r.error ?? "That didn't work."}{link}</Alert>;
  if (r.status === "awaiting_approval") return <Alert tone="warn">Some changes are waiting for approval in the sync centre.{link}</Alert>;
  if (r.status === "partial") return <Alert tone="warn">Done, but {data.counts.failed ?? 0} change(s) failed.{link}</Alert>;
  const n = Object.values(data.counts).reduce((a, b) => a + b, 0);
  return <Alert tone="ok">{r.dryRun ? `Preview ready: ${n} change(s) would be made.` : r.kind === "action" ? "Done." : `Done. ${data.counts.applied ?? 0} change(s) made.`}{link}</Alert>;
}
