"use client";

import { useState } from "react";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Alert, Empty, Loading } from "@/components/ui/feedback";
import { Checkbox, Field, Input, Select } from "@/components/ui/form";
import { Table, Td, Th } from "@/components/ui/table";
import { api } from "@/lib/api";
import { providerName } from "@/lib/format";
import { useAction, useApi } from "@/lib/hooks";
import { useOrg } from "@/lib/session";

interface Tag { externalId: string; name: string; isSmart: boolean; members: number }
interface Group { provider: string; externalId: string; name: string; email: string | null; groupType: string; isDynamic: boolean; members: number; createdByUs: boolean }
interface Mapping { id: string; sourceTagExternalId: string; provider: string; cloudGroupExternalId: string | null; direction: string; createMissing: boolean; groupName: string | null; enabled: boolean }

const DIRECTIONS: Record<string, string> = {
  source_to_cloud: "Tag → group (source decides)",
  cloud_to_source: "Group → tag (cloud decides)",
  bidirectional: "Tag → group (source decides)",
  manual: "Paused (manage by hand)",
};

export default function Groups() {
  const { org, can } = useOrg();
  const tags = useApi<Tag[]>(`/orgs/${org.id}/tags`);
  const groups = useApi<Group[]>(`/orgs/${org.id}/groups`);
  const mappings = useApi<Mapping[]>(`/orgs/${org.id}/mappings`);
  const tagName = new Map((tags.data ?? []).map((t) => [t.externalId, t]));
  const groupName = new Map((groups.data ?? []).map((g) => [`${g.provider}:${g.externalId}`, g]));
  const toggle = useAction(async (m: Mapping) => {
    await api(`/orgs/${org.id}/mappings/${m.id}`, { method: "PATCH", body: { enabled: !m.enabled } });
    mappings.reload();
  });
  const remove = useAction(async (m: Mapping) => {
    await api(`/orgs/${org.id}/mappings/${m.id}`, { method: "DELETE" });
    mappings.reload();
  });
  return (
    <>
      <PageHeader title="Tags and groups" description="Keep source tags and cloud groups in step. StewardSync only ever removes memberships it added itself; people added by hand are left alone." />
      <Card>
        <CardHeader title="Mappings" />
        {mappings.data?.length === 0 ? <Empty title="No mappings yet">Add one below.</Empty> : null}
        {mappings.data?.length ? (
          <Table>
            <thead><tr><Th>Source tag</Th><Th>Group</Th><Th>Direction</Th><Th /></tr></thead>
            <tbody>
              {mappings.data.map((m) => (
                <tr key={m.id} className={m.enabled ? "" : "opacity-60"}>
                  <Td>{tagName.get(m.sourceTagExternalId)?.name ?? m.sourceTagExternalId}</Td>
                  <Td>{m.cloudGroupExternalId ? groupName.get(`${m.provider}:${m.cloudGroupExternalId}`)?.name ?? m.cloudGroupExternalId : <span className="text-muted">New group “{m.groupName}”, created on next sync</span>}<span className="block text-xs text-muted">{providerName(m.provider)}</span></Td>
                  <Td>{DIRECTIONS[m.direction]}</Td>
                  <Td className="whitespace-nowrap text-right">{can("groups.manage") ? <><Button size="sm" onClick={() => toggle.run(m)}>{m.enabled ? "Pause" : "Resume"}</Button> <Button size="sm" variant="ghost" onClick={() => remove.run(m)}>Delete</Button></> : null}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        ) : null}
        {toggle.error || remove.error ? <CardBody><Alert>{toggle.error ?? remove.error}</Alert></CardBody> : null}
      </Card>
      {can("groups.manage") && tags.data && groups.data ? <NewMapping tags={tags.data} groups={groups.data} onSaved={mappings.reload} /> : null}
      <div className="grid gap-6 md:grid-cols-2">
        <Card>
          <CardHeader title="Source tags" />
          {tags.loading ? <Loading /> : null}
          <Table><tbody>{tags.data?.map((t) => <tr key={t.externalId}><Td>{t.name}{t.isSmart ? <Badge className="ml-2">Smart</Badge> : null}</Td><Td className="text-right tabular-nums text-muted">{t.members}</Td></tr>)}</tbody></Table>
        </Card>
        <Card>
          <CardHeader title="Cloud groups" />
          {groups.loading ? <Loading /> : null}
          <Table><tbody>{groups.data?.map((g) => <tr key={`${g.provider}:${g.externalId}`}><Td>{g.name}{g.isDynamic ? <Badge className="ml-2">Dynamic</Badge> : null}<span className="block text-xs text-muted">{providerName(g.provider)} · {g.groupType}</span></Td><Td className="text-right tabular-nums text-muted">{g.members}</Td></tr>)}</tbody></Table>
        </Card>
      </div>
    </>
  );
}

function NewMapping({ tags, groups, onSaved }: { tags: Tag[]; groups: Group[]; onSaved: () => void }) {
  const { org } = useOrg();
  const [tag, setTag] = useState("");
  const [provider, setProvider] = useState("m365");
  const [group, setGroup] = useState("");
  const [create, setCreate] = useState(false);
  const [groupNameValue, setGroupName] = useState("");
  const [direction, setDirection] = useState("source_to_cloud");
  const save = useAction(async () => {
    await api(`/orgs/${org.id}/mappings`, { method: "POST", body: { sourceTagExternalId: tag, provider, direction, ...(create ? { createMissing: true, groupName: groupNameValue, groupType: provider === "google" ? "google" : "security" } : { cloudGroupExternalId: group }) } });
    setTag("");
    setGroup("");
    setGroupName("");
    setCreate(false);
    onSaved();
  });
  const smart = tags.find((t) => t.externalId === tag)?.isSmart;
  return (
    <Card>
      <CardHeader title="Add a mapping" />
      <CardBody className="grid gap-4 md:grid-cols-4">
        <Field label="Source tag"><Select value={tag} onChange={(e) => setTag(e.target.value)}><option value="">Choose…</option>{tags.map((t) => <option key={t.externalId} value={t.externalId}>{t.name}</option>)}</Select></Field>
        <Field label="Service"><Select value={provider} onChange={(e) => { setProvider(e.target.value); setGroup(""); }}><option value="m365">Microsoft 365</option><option value="google">Google Workspace</option></Select></Field>
        <Field label="Group">
          {create ? <Input placeholder="New group name" value={groupNameValue} onChange={(e) => setGroupName(e.target.value)} /> : <Select value={group} onChange={(e) => setGroup(e.target.value)}><option value="">Choose…</option>{groups.filter((g) => g.provider === provider && !g.isDynamic).map((g) => <option key={g.externalId} value={g.externalId}>{g.name}</option>)}</Select>}
        </Field>
        <Field label="Direction" hint={smart ? "Smart tags can only flow tag → group." : undefined}><Select value={direction} onChange={(e) => setDirection(e.target.value)}>{Object.entries(DIRECTIONS).filter(([k]) => k !== "bidirectional").filter(([k]) => !smart || k === "source_to_cloud" || k === "manual").map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
        <div className="md:col-span-4 flex flex-wrap items-center justify-between gap-3">
          <Checkbox label="Create a new group" checked={create} onChange={(e) => setCreate(e.target.checked)} />
          <Button variant="primary" disabled={!tag || (!create && !group) || (create && groupNameValue.trim().length < 2)} pending={save.pending} onClick={() => save.run()}>Add mapping</Button>
        </div>
        {save.error ? <div className="md:col-span-4"><Alert>{save.error}</Alert></div> : null}
      </CardBody>
    </Card>
  );
}
