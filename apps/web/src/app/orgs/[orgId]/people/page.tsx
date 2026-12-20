"use client";

import Link from "next/link";
import { useState } from "react";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Alert, Empty, Loading } from "@/components/ui/feedback";
import { Input, Select } from "@/components/ui/form";
import { Table, Td, Th } from "@/components/ui/table";
import { providerName } from "@/lib/format";
import { useApi } from "@/lib/hooks";
import { useOrg } from "@/lib/session";

interface PersonRow {
  id: string;
  displayName: string;
  status: string;
  sourceRecords: { externalId: string; email: string | null; tagIds: string[]; missingSince: string | null }[];
  cloudIdentities: { id: string; provider: string; username: string; accountEnabled: boolean; createdByUs: boolean }[];
}

export default function People() {
  const { org } = useOrg();
  const [q, setQ] = useState("");
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [account, setAccount] = useState("any");
  const [tag, setTag] = useState("");
  const [page, setPage] = useState(1);
  const tags = useApi<{ externalId: string; name: string }[]>(`/orgs/${org.id}/tags`);
  const params = new URLSearchParams({ page: String(page), account, ...(search ? { q: search } : {}), ...(status ? { status } : {}), ...(tag ? { tag } : {}) });
  const list = useApi<{ total: number; pageSize: number; people: PersonRow[] }>(`/orgs/${org.id}/people?${params}`);
  const tagName = new Map((tags.data ?? []).map((t) => [t.externalId, t.name]));
  const pages = list.data ? Math.max(1, Math.ceil(list.data.total / list.data.pageSize)) : 1;

  return (
    <>
      <PageHeader title="People" description="Everyone imported from your source system. Children are never imported." />
      <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); setPage(1); setSearch(q); }}>
        <Input className="max-w-xs" placeholder="Search name, email or username" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search" />
        <Select className="w-auto" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} aria-label="Status">
          <option value="">Any status</option>
          <option value="managed">Managed</option>
          <option value="unmanaged">Unmanaged</option>
          <option value="excluded">Excluded</option>
        </Select>
        <Select className="w-auto" value={account} onChange={(e) => { setAccount(e.target.value); setPage(1); }} aria-label="Account">
          <option value="any">With or without accounts</option>
          <option value="none">No account</option>
          <option value="m365">Has Microsoft 365</option>
          <option value="google">Has Google Workspace</option>
        </Select>
        <Select className="w-auto" value={tag} onChange={(e) => { setTag(e.target.value); setPage(1); }} aria-label="Tag">
          <option value="">Any tag</option>
          {tags.data?.map((t) => <option key={t.externalId} value={t.externalId}>{t.name}</option>)}
        </Select>
        <Button type="submit">Search</Button>
      </form>
      {list.error ? <Alert>{list.error.message}</Alert> : null}
      <Card>
        {list.loading && !list.data ? <Loading /> : null}
        {list.data && list.data.people.length === 0 ? <Empty title="No one matches">Try a different search, or run a sync to import people.</Empty> : null}
        {list.data && list.data.people.length > 0 ? (
          <Table>
            <thead>
              <tr><Th>Name</Th><Th>Source email</Th><Th>Tags</Th><Th>Accounts</Th><Th>Status</Th></tr>
            </thead>
            <tbody>
              {list.data.people.map((p) => {
                const c = p.sourceRecords[0];
                return (
                  <tr key={p.id} className="hover:bg-bg">
                    <Td><Link className="font-medium text-brand hover:underline" href={`/orgs/${org.id}/people/${p.id}`}>{p.displayName}</Link>{c?.missingSince ? <Badge tone="warn" className="ml-2">Gone from source</Badge> : null}</Td>
                    <Td className="text-muted">{c?.email ?? "—"}</Td>
                    <Td><div className="flex flex-wrap gap-1">{(c?.tagIds ?? []).slice(0, 4).map((t) => <Badge key={t}>{tagName.get(t) ?? t}</Badge>)}{(c?.tagIds.length ?? 0) > 4 ? <Badge>+{c!.tagIds.length - 4}</Badge> : null}</div></Td>
                    <Td>{p.cloudIdentities.length === 0 ? <span className="text-muted">None</span> : p.cloudIdentities.map((i) => <div key={i.id} className="text-xs"><span className="text-muted">{providerName(i.provider)}:</span> {i.username}{!i.accountEnabled ? <Badge tone="bad" className="ml-1">Disabled</Badge> : null}</div>)}</Td>
                    <Td><Badge tone={p.status === "managed" ? "ok" : "neutral"}>{p.status}</Badge></Td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        ) : null}
      </Card>
      {list.data && pages > 1 ? (
        <div className="flex items-center justify-between text-sm">
          <span className="text-muted">{list.data.total.toLocaleString("en-GB")} people · page {page} of {pages}</span>
          <div className="flex gap-2">
            <Button size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button>
            <Button size="sm" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</Button>
          </div>
        </div>
      ) : null}
    </>
  );
}
