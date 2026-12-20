"use client";

import Link from "next/link";
import { useParams, usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Loading } from "@/components/ui/feedback";
import { cn } from "@/lib/cn";
import { OrgProvider, useMe, useOrg } from "@/lib/session";
import type { Permission } from "@stewardsync/core/rbac";

const NAV: { href: string; label: string; perm: Permission }[] = [
  { href: "", label: "Dashboard", perm: "organisation.read" },
  { href: "/people", label: "People", perm: "people.read" },
  { href: "/matching", label: "Matching centre", perm: "people.read" },
  { href: "/groups", label: "Tags and groups", perm: "groups.read" },
  { href: "/rules", label: "Automation rules", perm: "rules.read" },
  { href: "/sync", label: "Sync centre", perm: "sync.read" },
  { href: "/credentials", label: "Credentials", perm: "credentials.reveal" },
  { href: "/integrations", label: "Integrations", perm: "integrations.read" },
  { href: "/settings", label: "Settings", perm: "organisation.read" },
  { href: "/members", label: "Members and access", perm: "roles.read" },
  { href: "/audit", label: "Audit log", perm: "audit.read" },
];

function Shell({ children }: { children: ReactNode }) {
  const { org, me, can } = useOrg();
  const path = usePathname();
  const base = `/orgs/${org.id}`;
  return (
    <div className="flex min-h-screen">
      <aside className="hidden w-60 shrink-0 border-r border-line bg-surface md:flex md:flex-col">
        <div className="border-b border-line px-4 py-4">
          <Link href="/" className="text-xs font-medium uppercase tracking-wide text-muted hover:underline">StewardSync</Link>
          <p className="mt-1 font-semibold leading-tight">{org.name}</p>
          {org.support ? <Badge tone="warn" className="mt-2">Support access, read-only</Badge> : null}
        </div>
        <nav className="flex-1 space-y-0.5 p-2" aria-label="Main">
          {NAV.filter((n) => can(n.perm)).map((n) => {
            const href = `${base}${n.href}`;
            const active = n.href === "" ? path === base : path.startsWith(href);
            return (
              <Link key={n.href} href={href} aria-current={active ? "page" : undefined} className={cn("block rounded-md px-3 py-2 text-sm", active ? "bg-brand/10 font-medium text-brand" : "text-ink hover:bg-bg")}>
                {n.label}
              </Link>
            );
          })}
        </nav>
        <div className="border-t border-line px-4 py-3 text-xs text-muted">
          <p className="truncate">{me.email}</p>
          <button className="mt-1 hover:underline" onClick={async () => { await fetch("/api/auth/logout", { method: "POST" }); window.location.href = "/sign-in"; }}>Sign out</button>
        </div>
      </aside>
      <div className="min-w-0 flex-1">
        <div className="border-b border-line bg-surface px-4 py-2 md:hidden">
          <select aria-label="Go to" className="w-full bg-transparent text-sm" value={path} onChange={(e) => (window.location.href = e.target.value)}>
            {NAV.filter((n) => can(n.perm)).map((n) => <option key={n.href} value={`${base}${n.href}`}>{n.label}</option>)}
          </select>
        </div>
        <main className="mx-auto max-w-6xl space-y-6 px-4 py-6 md:px-8">{children}</main>
      </div>
    </div>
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
