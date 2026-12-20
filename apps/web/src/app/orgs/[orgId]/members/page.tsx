"use client";

import { useState } from "react";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Alert, Loading } from "@/components/ui/feedback";
import { Field, Input, Select } from "@/components/ui/form";
import { Table, Td, Th } from "@/components/ui/table";
import { api } from "@/lib/api";
import { ROLE_LABELS, when } from "@/lib/format";
import { useAction, useApi } from "@/lib/hooks";
import { useOrg } from "@/lib/session";

interface Members {
  members: { user: { id: string; email: string; displayName: string; idp: string; disabled: boolean }; roles: { role: string; scope: unknown }[] }[];
  invites: { id: string; email: string; idp: string; role: string; expiresAt: string }[];
}
interface Grant { id: string; reason: string; expiresAt: string; revokedAt: string | null; createdAt: string }

export default function MembersPage() {
  const { org, me, can } = useOrg();
  const d = useApi<Members>(`/orgs/${org.id}/members`);
  const grants = useApi<Grant[]>(`/orgs/${org.id}/support-grants`);
  const [email, setEmail] = useState("");
  const [idp, setIdp] = useState("entra");
  const [role, setRole] = useState("read_only_auditor");
  const invite = useAction(async () => {
    await api(`/orgs/${org.id}/invites`, { method: "POST", body: { email, idp, role } });
    setEmail("");
    d.reload();
  });
  const revoke = useAction(async (id: string) => {
    await api(`/orgs/${org.id}/invites/${id}`, { method: "DELETE" });
    d.reload();
  });
  const setRoles = useAction(async (userId: string, roles: string[]) => {
    await api(`/orgs/${org.id}/members/${userId}/roles`, { method: "PUT", body: { roles: roles.map((r) => ({ role: r })) } });
    d.reload();
  });
  const [staff, setStaff] = useState("");
  const [hours, setHours] = useState(4);
  const [why, setWhy] = useState("");
  const grant = useAction(async () => {
    await api(`/orgs/${org.id}/support-grants`, { method: "POST", body: { portalUserEmail: staff, hours, reason: why } });
    setStaff("");
    setWhy("");
    grants.reload();
  });
  const endGrant = useAction(async (id: string) => {
    await api(`/orgs/${org.id}/support-grants/${id}`, { method: "DELETE" });
    grants.reload();
  });
  const manage = can("roles.manage");
  if (!d.data) return d.error ? <Alert>{d.error.message}</Alert> : <Loading />;
  return (
    <>
      <PageHeader title="Members and access" description="Who can use StewardSync for this organisation. People sign in with their Microsoft or Google account; there are no separate passwords." />
      {setRoles.error || revoke.error ? <Alert>{setRoles.error ?? revoke.error}</Alert> : null}
      <Card>
        <Table>
          <thead><tr><Th>Member</Th><Th>Role</Th><Th /></tr></thead>
          <tbody>
            {d.data.members.map((m) => (
              <tr key={m.user.id}>
                <Td>{m.user.displayName}{m.user.id === me.id ? <Badge className="ml-2">You</Badge> : null}<span className="block text-xs text-muted">{m.user.email}</span></Td>
                <Td>
                  {manage ? (
                    <Select className="w-auto" value={m.roles[0]?.role ?? ""} onChange={(e) => setRoles.run(m.user.id, [e.target.value])} aria-label={`Role for ${m.user.displayName}`}>
                      {Object.entries(ROLE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                    </Select>
                  ) : m.roles.map((r) => ROLE_LABELS[r.role] ?? r.role).join(", ")}
                </Td>
                <Td className="text-right">{manage && m.user.id !== me.id ? <Button size="sm" variant="ghost" onClick={() => setRoles.run(m.user.id, [])}>Remove</Button> : null}</Td>
              </tr>
            ))}
            {d.data.invites.map((i) => (
              <tr key={i.id} className="text-muted">
                <Td>{i.email}<Badge tone="warn" className="ml-2">Invited</Badge><span className="block text-xs">{i.idp === "entra" ? "Microsoft" : "Google"} · expires {when(i.expiresAt)}</span></Td>
                <Td>{ROLE_LABELS[i.role] ?? i.role}</Td>
                <Td className="text-right">{manage ? <Button size="sm" variant="ghost" onClick={() => revoke.run(i.id)}>Cancel</Button> : null}</Td>
              </tr>
            ))}
          </tbody>
        </Table>
      </Card>
      {manage ? (
        <Card>
          <CardHeader title="Invite someone" description="They'll get access the first time they sign in with this address. Invitations last 7 days." />
          <CardBody className="grid gap-4 md:grid-cols-4">
            <Field label="Email"><Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
            <Field label="Signs in with"><Select value={idp} onChange={(e) => setIdp(e.target.value)}><option value="entra">Microsoft</option><option value="google">Google</option></Select></Field>
            <Field label="Role"><Select value={role} onChange={(e) => setRole(e.target.value)}>{Object.entries(ROLE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
            <div className="pt-6"><Button variant="primary" disabled={!email} pending={invite.pending} onClick={() => invite.run()}>Send invitation</Button></div>
            {invite.error ? <div className="md:col-span-4"><Alert>{invite.error}</Alert></div> : null}
          </CardBody>
        </Card>
      ) : null}
      <Card>
        <CardHeader title="Support access" description="Platform support can only see this organisation while you allow it. Access is read-only, time-limited and recorded in the audit log." />
        <CardBody className="space-y-4">
          {grants.data?.filter((g) => !g.revokedAt && new Date(g.expiresAt) > new Date()).map((g) => (
            <div key={g.id} className="flex items-center justify-between rounded-md border border-line p-3 text-sm">
              <span>{g.reason}<span className="block text-xs text-muted">Until {when(g.expiresAt)}</span></span>
              {can("support.manage") ? <Button size="sm" onClick={() => endGrant.run(g.id)}>End now</Button> : null}
            </div>
          ))}
          {can("support.manage") ? (
            <div className="grid gap-4 md:grid-cols-4">
              <Field label="Support team member's email"><Input type="email" value={staff} onChange={(e) => setStaff(e.target.value)} /></Field>
              <Field label="For how long"><Select value={hours} onChange={(e) => setHours(Number(e.target.value))}>{[1, 4, 24, 72].map((h) => <option key={h} value={h}>{h} hour{h > 1 ? "s" : ""}</option>)}</Select></Field>
              <Field label="Why"><Input value={why} onChange={(e) => setWhy(e.target.value)} placeholder="Investigating failed sync" /></Field>
              <div className="pt-6"><Button disabled={!staff || why.trim().length < 5} pending={grant.pending} onClick={() => grant.run()}>Allow access</Button></div>
            </div>
          ) : null}
          {grant.error || endGrant.error ? <Alert>{grant.error ?? endGrant.error}</Alert> : null}
        </CardBody>
      </Card>
    </>
  );
}
