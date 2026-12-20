"use client";

import { PageHeader } from "@/components/page-header";
import { Badge, statusTone } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Alert, Loading } from "@/components/ui/feedback";
import { Table, Td, Th } from "@/components/ui/table";
import { when } from "@/lib/format";
import { useApi } from "@/lib/hooks";
import { useOrg } from "@/lib/session";

interface Event { id: string; at: string; actorType: string; actorId: string; actor: { email: string; displayName: string } | null; action: string; result: string; targetType: string | null; targetId: string | null; detail: unknown; ip: string | null }

export default function Audit() {
  const { org } = useOrg();
  const ev = useApi<Event[]>(`/orgs/${org.id}/audit?limit=200`);
  return (
    <>
      <PageHeader title="Audit log" description="Every change, sign-in-protected action and denied attempt. Entries can't be edited or deleted. Secrets are never recorded." />
      {ev.error ? <Alert>{ev.error.message}</Alert> : null}
      <Card>
        {ev.loading && !ev.data ? <Loading /> : null}
        <Table>
          <thead><tr><Th>When</Th><Th>Who</Th><Th>What</Th><Th>Result</Th><Th>Details</Th></tr></thead>
          <tbody>
            {ev.data?.map((e) => (
              <tr key={e.id}>
                <Td className="whitespace-nowrap text-muted">{when(e.at)}</Td>
                <Td className="text-xs">{e.actorType === "system" ? "StewardSync" : (e.actor?.displayName ?? e.actorId.slice(0, 8))}</Td>
                <Td className="font-mono text-xs">{e.action}</Td>
                <Td><Badge tone={e.result === "success" ? "ok" : statusTone(e.result === "denied" ? "rejected" : "failed")}>{e.result}</Badge></Td>
                <Td><details className="text-xs"><summary className="cursor-pointer text-muted">{e.targetType ?? "—"}</summary><pre className="mt-1 max-w-xl overflow-x-auto whitespace-pre-wrap">{JSON.stringify(e.detail, null, 2)}</pre></details></Td>
              </tr>
            ))}
          </tbody>
        </Table>
      </Card>
    </>
  );
}
