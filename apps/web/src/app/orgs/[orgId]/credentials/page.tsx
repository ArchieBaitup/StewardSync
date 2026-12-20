"use client";

import { useState } from "react";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Alert, Dialog, Empty, Loading } from "@/components/ui/feedback";
import { Table, Td, Th } from "@/components/ui/table";
import { api } from "@/lib/api";
import { ago, providerName, when } from "@/lib/format";
import { useAction, useApi } from "@/lib/hooks";
import { useOrg } from "@/lib/session";

const KIND: Record<string, string> = { initial_password: "First password", password_reset: "Temporary password", temporary_access_pass: "Temporary Access Pass", backup_codes: "Backup codes" };

export default function Credentials() {
  const { org } = useOrg();
  const list = useApi<{ id: string; provider: string; kind: string; username: string; expiresAt: string; createdAt: string }[]>(`/orgs/${org.id}/credentials`);
  const [shown, setShown] = useState<{ kind: string; username: string; secret: string } | null>(null);
  const reveal = useAction(async (id: string) => {
    setShown(await api(`/orgs/${org.id}/credentials/${id}/reveal`, { method: "POST" }));
    list.reload();
  });
  return (
    <>
      <PageHeader title="Credentials to hand over" description="Passwords and passes StewardSync created. Each can be shown once, then it's deleted. Unshown ones are deleted after 7 days." />
      {reveal.error ? <Alert>{reveal.error}</Alert> : null}
      <Card>
        {list.loading && !list.data ? <Loading /> : null}
        {list.data?.length === 0 ? <Empty title="Nothing waiting" /> : null}
        {list.data?.length ? (
          <Table>
            <thead><tr><Th>Account</Th><Th>What</Th><Th>Created</Th><Th>Expires</Th><Th /></tr></thead>
            <tbody>
              {list.data.map((c) => (
                <tr key={c.id}>
                  <Td>{c.username}<span className="block text-xs text-muted">{providerName(c.provider)}</span></Td>
                  <Td>{KIND[c.kind] ?? c.kind}</Td>
                  <Td className="text-muted">{ago(c.createdAt)}</Td>
                  <Td className="text-muted">{when(c.expiresAt)}</Td>
                  <Td className="text-right"><Button size="sm" variant="primary" pending={reveal.pending} onClick={() => reveal.run(c.id)}>Show once</Button></Td>
                </tr>
              ))}
            </tbody>
          </Table>
        ) : null}
      </Card>
      <Dialog open={Boolean(shown)} onClose={() => setShown(null)} title={shown ? `${KIND[shown.kind] ?? shown.kind} for ${shown.username}` : ""} footer={<Button variant="primary" onClick={() => setShown(null)}>I&apos;ve copied it</Button>}>
        <p className="text-sm">Give this to the person securely, for example in person or by phone. It won&apos;t be shown again.</p>
        <pre className="select-all whitespace-pre-wrap rounded-md border border-line bg-bg p-3 font-mono text-base">{shown?.secret}</pre>
      </Dialog>
    </>
  );
}
