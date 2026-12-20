"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Alert } from "@/components/ui/feedback";
import { Field, Input } from "@/components/ui/form";
import { api } from "@/lib/api";
import { logoUrl, useOrgBranding, type Branding } from "@/lib/brand";
import { useAction } from "@/lib/hooks";
import { useOrg } from "@/lib/session";

const HEX = /^#[0-9a-fA-F]{6}$/;

/** Organisation branding: display name, accent colour and logo. */
export function BrandingCard() {
  const { org, can } = useOrg();
  const { branding, reload } = useOrgBranding();
  const edit = can("organisation.update");
  const [name, setName] = useState("");
  const [color, setColor] = useState("#0f5c4d");
  const [msg, setMsg] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  useEffect(() => {
    setName(branding?.displayName ?? "");
    setColor(branding?.accentColor ?? "#0f5c4d");
  }, [branding]);

  const save = useAction(async () => {
    const r = await api<Branding>(`/orgs/${org.id}/branding`, { method: "PUT", body: { displayName: name.trim() || null, accentColor: HEX.test(color) ? color : null } });
    setMsg(r.palette?.adjusted ? "Saved. We adjusted the colour slightly so text stays readable in light and dark mode." : "Saved.");
    reload();
  });
  const reset = useAction(async () => {
    await api(`/orgs/${org.id}/branding`, { method: "PUT", body: { displayName: null, accentColor: null } });
    setMsg("Back to the StewardSync defaults.");
    reload();
  });
  const upload = useAction(async (f: File) => {
    if (f.size > 256 * 1024) throw new Error("The logo must be 256 KB or smaller.");
    await api(`/orgs/${org.id}/branding/logo`, { method: "PUT", raw: f });
    setMsg("Logo updated.");
    reload();
  });
  const removeLogo = useAction(async () => {
    await api(`/orgs/${org.id}/branding/logo`, { method: "DELETE" });
    setMsg("Logo removed.");
    reload();
  });
  const logo = logoUrl(org.id, branding);
  const error = save.error ?? reset.error ?? upload.error ?? removeLogo.error;

  return (
    <Card>
      <CardHeader title="Branding" description="Make the portal look like your organisation. Your logo and colour appear for everyone in this organisation; StewardSync stays in the footer." />
      <CardBody className="grid gap-8 lg:grid-cols-[1fr_280px]">
        <fieldset disabled={!edit} className="space-y-5">
          <Field label="Name shown in the portal" hint={`Leave empty to use “${org.name}”.`}>
            <Input value={name} maxLength={80} placeholder={org.name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label="Accent colour" hint="Used for buttons, links and the selected menu item. We adjust it if it would be hard to read.">
            <div className="flex items-center gap-3">
              <input type="color" aria-label="Pick a colour" value={HEX.test(color) ? color : "#0f5c4d"} onChange={(e) => setColor(e.target.value)} className="h-9 w-12 cursor-pointer rounded-lg border border-line bg-surface p-1" />
              <Input value={color} onChange={(e) => setColor(e.target.value)} className="max-w-32 font-mono" aria-label="Hex colour" />
            </div>
          </Field>
          <div className="space-y-2">
            <span className="text-sm font-medium">Logo</span>
            <div className="flex flex-wrap items-center gap-3">
              <span className="grid size-14 place-items-center overflow-hidden rounded-xl bg-subtle ring-1 ring-line">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {logo ? <img src={logo} alt="Current logo" className="size-full object-contain" /> : <span className="text-xs text-muted">None</span>}
              </span>
              <input ref={file} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) upload.run(f); e.target.value = ""; }} />
              <Button size="sm" pending={upload.pending} onClick={() => file.current?.click()}>{logo ? "Replace logo" : "Upload logo"}</Button>
              {logo ? <Button size="sm" variant="ghost" pending={removeLogo.pending} onClick={() => removeLogo.run()}>Remove</Button> : null}
            </div>
            <span className="block text-xs text-muted">Square PNG, JPEG or WebP, up to 256 KB. At least 128 × 128 pixels looks best.</span>
          </div>
          {error ? <Alert>{error}</Alert> : null}
          {msg && !error ? <Alert tone="ok">{msg}</Alert> : null}
          <div className="flex gap-2">
            <Button variant="primary" pending={save.pending} onClick={() => { setMsg(null); save.run(); }}>Save branding</Button>
            {branding?.accentColor || branding?.displayName ? <Button variant="ghost" pending={reset.pending} onClick={() => { setMsg(null); reset.run(); }}>Use StewardSync defaults</Button> : null}
          </div>
        </fieldset>
        <Preview name={name.trim() || org.name} color={HEX.test(color) ? color : "#0f5c4d"} logo={logo} />
      </CardBody>
    </Card>
  );
}

/** A small mock of the sidebar using the chosen colour (as entered; the saved one may be adjusted). */
function Preview({ name, color, logo }: { name: string; color: string; logo: string | null }) {
  return (
    <div aria-hidden className="rounded-xl border border-line bg-bg p-4">
      <p className="mb-3 text-[11px] font-semibold uppercase tracking-[0.08em] text-muted">Preview</p>
      <div className="rounded-lg border border-line bg-surface p-3">
        <div className="flex items-center gap-2.5">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {logo ? <img src={logo} alt="" className="size-8 rounded-md object-contain ring-1 ring-line" /> : <span className="grid size-8 place-items-center rounded-md text-xs font-extrabold text-white" style={{ background: color }}>{name.slice(0, 1).toUpperCase()}</span>}
          <span className="truncate font-display text-sm font-bold">{name}</span>
        </div>
        <div className="mt-3 space-y-1">
          <div className="rounded-md px-2.5 py-1.5 text-xs font-medium text-white" style={{ background: color }}>Dashboard</div>
          <div className="px-2.5 py-1.5 text-xs text-muted">People</div>
          <div className="px-2.5 py-1.5 text-xs text-muted">Automation rules</div>
        </div>
        <div className="mt-3 inline-flex rounded-md px-3 py-1.5 text-xs font-semibold text-white" style={{ background: color }}>Sync now</div>
      </div>
    </div>
  );
}
