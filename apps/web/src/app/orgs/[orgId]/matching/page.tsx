"use client";

import Link from "next/link";
import { useState } from "react";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Alert, Empty, Loading } from "@/components/ui/feedback";
import { Input, Select } from "@/components/ui/form";
import { Table, Td, Th } from "@/components/ui/table";
import { api } from "@/lib/api";
import { providerName } from "@/lib/format";
import { useAction, useApi } from "@/lib/hooks";
import { useOrg } from "@/lib/session";

interface Suggestion {
  id: string;
  confidence: number;
  reason: string | null;
  person: { id: string; displayName: string; sourceRecords: { email: string | null }[] } | null;
  identity: { id: string; provider: string; username: string; primaryEmail: string | null; displayName: string | null; accountEnabled: boolean } | null;
}
interface Identity { id: string; provider: string; username: string; displayName: string | null; primaryEmail: string | null; accountEnabled: boolean }

export default function Matching() {
  const { org, can } = useOrg();
  const list = useApi<Suggestion[]>(`/orgs/${org.id}/matching?status=suggested`);
  const decide = useAction(async (id: string, approve: boolean) => {
    await api(`/orgs/${org.id}/matching/${id}/${approve ? "approve" : "reject"}`, { method: "POST" });
    list.reload();
  });
  return (
    <>
      <PageHeader title="Matching centre" description="StewardSync links people to existing accounts automatically only when an email or alias matches exactly. Everything else waits here for you. Linking never renames an account." />
      {decide.error ? <Alert>{decide.error}</Alert> : null}
      <Card>
        <CardHeader title="Suggested matches" description="Similar names without a matching email. Check each one before approving." />
        {list.loading && !list.data ? <Loading /> : null}
        {list.data?.length === 0 ? <Empty title="Nothing to review">New suggestions appear here after each sync.</Empty> : null}
        {list.data?.length ? (
          <Table>
            <thead><tr><Th>Person (source)</Th><Th>Account</Th><Th>Why</Th><Th /></tr></thead>
            <tbody>
              {list.data.map((s) => (
                <tr key={s.id}>
                  <Td>{s.person ? <Link className="font-medium text-brand hover:underline" href={`/orgs/${org.id}/people/${s.person.id}`}>{s.person.displayName}</Link> : "—"}<span className="block text-xs text-muted">{s.person?.sourceRecords[0]?.email ?? "no email"}</span></Td>
                  <Td>{s.identity?.username}<span className="block text-xs text-muted">{providerName(s.identity?.provider ?? "")} · {s.identity?.displayName}</span></Td>
                  <Td className="text-muted">{s.reason}<Badge tone="warn" className="ml-2">{s.confidence}%</Badge></Td>
                  <Td className="whitespace-nowrap text-right">
                    {can("identity.link") ? <><Button size="sm" variant="primary" onClick={() => decide.run(s.id, true)}>Link</Button> <Button size="sm" onClick={() => decide.run(s.id, false)}>Not the same person</Button></> : null}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        ) : null}
      </Card>
      {can("identity.link") ? <ManualLink onLinked={list.reload} /> : null}
    </>
  );
}

function ManualLink({ onLinked }: { onLinked: () => void }) {
  const { org } = useOrg();
  const [q, setQ] = useState("");
  const [pq, setPq] = useState("");
  const [identity, setIdentity] = useState("");
  const [person, setPerson] = useState("");
  const ids = useApi<Identity[]>(`/orgs/${org.id}/identities?unlinked=true${q ? `&q=${encodeURIComponent(q)}` : ""}`);
  const people = useApi<{ people: { id: string; displayName: string }[] }>(pq.length >= 2 ? `/orgs/${org.id}/people?q=${encodeURIComponent(pq)}&pageSize=20` : null);
  const link = useAction(async () => {
    await api(`/orgs/${org.id}/matching/link`, { method: "POST", body: { personId: person, cloudIdentityId: identity } });
    setIdentity("");
    setPerson("");
    ids.reload();
    onLinked();
  });
  return (
    <Card>
      <CardHeader title="Link an account by hand" description="For accounts that don't match by email, such as a shared login that belongs to one volunteer." />
      <CardBody className="grid gap-4 md:grid-cols-2">
        <div className="space-y-2">
          <Input placeholder="Search unlinked accounts" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search accounts" />
          <Select size={8} value={identity} onChange={(e) => setIdentity(e.target.value)} aria-label="Account" className="h-auto">
            {ids.data?.map((i) => <option key={i.id} value={i.id}>{i.username} ({providerName(i.provider)})</option>)}
          </Select>
        </div>
        <div className="space-y-2">
          <Input placeholder="Search people (2+ letters)" value={pq} onChange={(e) => setPq(e.target.value)} aria-label="Search people" />
          <Select size={8} value={person} onChange={(e) => setPerson(e.target.value)} aria-label="Person" className="h-auto">
            {people.data?.people.map((p) => <option key={p.id} value={p.id}>{p.displayName}</option>)}
          </Select>
        </div>
        <div className="md:col-span-2">
          {link.error ? <Alert>{link.error}</Alert> : null}
          <Button variant="primary" disabled={!identity || !person} pending={link.pending} onClick={() => link.run()}>Link account to person</Button>
        </div>
      </CardBody>
    </Card>
  );
}
