"use client";

import Link from "next/link";
import { useParams, usePathname } from "next/navigation";
import type { ReactNode } from "react";
import {
  ArrowLeftRight, GitMerge, KeyRound, LayoutDashboard, LogOut, PlugZap, ScrollText, Settings, Shield, Tags, Users, Workflow,
  type LucideIcon,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Loading } from "@/components/ui/feedback";
import { Mark } from "@/components/logo";
import { BrandCtx, brandStyle, logoUrl, useBranding } from "@/lib/brand";
import { cn } from "@/lib/cn";
import { OrgProvider, useMe, useOrg } from "@/lib/session";
import type { Permission } from "@stewardsync/core/rbac";

const NAV: { href: string; label: string; perm: Permission; icon: LucideIcon; section?: string }[] = [
  { href: "", label: "Dashboard", perm: "organisation.read", icon: LayoutDashboard },
  { href: "/people", label: "People", perm: "people.read", icon: Users, section: "Directory" },
  { href: "/matching", label: "Matching centre", perm: "people.read", icon: GitMerge },
  { href: "/groups", label: "Tags and groups", perm: "groups.read", icon: Tags },
  { href: "/rules", label: "Automation rules", perm: "rules.read", icon: Workflow, section: "Automation" },
  { href: "/sync", label: "Sync centre", perm: "sync.read", icon: ArrowLeftRight },
  { href: "/credentials", label: "Credentials", perm: "credentials.reveal", icon: KeyRound },
  { href: "/integrations", label: "Integrations", perm: "integrations.read", icon: PlugZap, section: "Organisation" },
  { href: "/settings", label: "Settings", perm: "organisation.read", icon: Settings },
  { href: "/members", label: "Members and access", perm: "roles.read", icon: Shield },
  { href: "/audit", label: "Audit log", perm: "audit.read", icon: ScrollText },
];

function OrgIdentity({ name, logo }: { name: string; logo: string | null }) {
  return (
    <div className="flex min-w-0 items-center gap-3">
      {logo ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={logo} alt="" className="size-9 shrink-0 rounded-lg bg-surface object-contain ring-1 ring-line" />
      ) : (
        <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-brand font-display text-sm font-extrabold text-brand-ink">{initials(name)}</span>
      )}
      <span className="min-w-0">
        <span className="block truncate font-display text-[15px] font-bold leading-tight">{name}</span>
        <span className="block text-[11px] font-medium uppercase tracking-[0.08em] text-muted">Identity hub</span>
      </span>
    </div>
  );
}

function initials(name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("") || "?";
}

async function signOut() {
  await fetch("/api/auth/logout", { method: "POST" });
  window.location.href = "/sign-in";
}

function Shell({ children }: { children: ReactNode }) {
  const { org, me, can } = useOrg();
  const path = usePathname();
  const b = useBranding(org.id);
  const base = `/orgs/${org.id}`;
  const name = b.data?.displayName ?? org.name;
  const logo = logoUrl(org.id, b.data);
  const items = NAV.filter((n) => can(n.perm));
  return (
    <BrandCtx.Provider value={{ branding: b.data, reload: b.reload }}>
      <div className="flex min-h-screen" data-org-brand={b.data?.palette ? "" : undefined} style={brandStyle(b.data)}>
        <aside className="sticky top-0 hidden h-screen w-64 shrink-0 flex-col border-r border-line bg-surface/70 backdrop-blur md:flex">
          <div className="px-4 pb-4 pt-5">
            <Link href="/" className="block rounded-xl p-2 -m-2 hover:bg-subtle" title="Switch organisation">
              <OrgIdentity name={name} logo={logo} />
            </Link>
            {org.support ? <Badge tone="warn" className="mt-3">Support access · read-only</Badge> : null}
          </div>
          <nav className="flex-1 overflow-y-auto px-3 pb-4" aria-label="Main">
            {items.map((n) => {
              const href = `${base}${n.href}`;
              const active = n.href === "" ? path === base : path.startsWith(href);
              const Icon = n.icon;
              return (
                <div key={n.href}>
                  {n.section ? <p className="px-3 pb-1.5 pt-5 text-[11px] font-semibold uppercase tracking-[0.08em] text-muted/80">{n.section}</p> : null}
                  <Link href={href} aria-current={active ? "page" : undefined} className={cn("group flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors", active ? "bg-brand text-brand-ink shadow-sm" : "text-ink/80 hover:bg-subtle hover:text-ink")}>
                    <Icon className={cn("size-4 shrink-0", active ? "" : "text-muted group-hover:text-ink")} aria-hidden />
                    {n.label}
                  </Link>
                </div>
              );
            })}
          </nav>
          <div className="border-t border-line p-3">
            <div className="flex items-center gap-3 rounded-lg px-2 py-2">
              <span className="grid size-8 shrink-0 place-items-center rounded-full bg-subtle text-xs font-bold text-muted">{initials(me.displayName || me.email)}</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{me.displayName}</span>
                <span className="block truncate text-xs text-muted">{me.email}</span>
              </span>
              <button onClick={signOut} className="rounded-md p-1.5 text-muted hover:bg-subtle hover:text-ink" title="Sign out" aria-label="Sign out"><LogOut className="size-4" /></button>
            </div>
            <a href="/" className="mt-1 flex items-center gap-2 px-2 text-[11px] text-muted hover:text-ink">
              <Mark className="size-4" title="" /> Powered by <span className="font-display font-bold">StewardSync</span>
            </a>
          </div>
        </aside>
        <div className="min-w-0 flex-1">
          <div className="sticky top-0 z-10 flex items-center gap-3 border-b border-line bg-surface/90 px-4 py-3 backdrop-blur md:hidden">
            <OrgIdentity name={name} logo={logo} />
            <select aria-label="Go to" className="ml-auto max-w-[45%] rounded-lg border border-line bg-surface px-2 py-1.5 text-sm" value={items.find((n) => (n.href === "" ? path === base : path.startsWith(`${base}${n.href}`)))?.href ?? ""} onChange={(e) => (window.location.href = `${base}${e.target.value}`)}>
              {items.map((n) => <option key={n.href} value={n.href}>{n.label}</option>)}
            </select>
          </div>
          <main className="mx-auto max-w-6xl space-y-6 px-4 py-6 md:px-10 md:py-10">{children}</main>
        </div>
      </div>
    </BrandCtx.Provider>
  );
}

export default function OrgLayout({ children }: { children: ReactNode }) {
  const { orgId } = useParams<{ orgId: string }>();
  const { data: me, loading } = useMe();
  if (loading || !me) return <Loading />;
  return (
    <OrgProvider me={me} orgId={orgId}>
      <Shell>{children}</Shell>
    </OrgProvider>
  );
}

