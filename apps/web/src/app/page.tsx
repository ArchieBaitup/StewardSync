"use client";

import Link from "next/link";
import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Empty, Loading } from "@/components/ui/feedback";
import { Badge } from "@/components/ui/badge";
import { Logo } from "@/components/logo";
import { ROLE_LABELS, when } from "@/lib/format";
import { useMe } from "@/lib/session";

export default function Home() {
  const { data: me, loading } = useMe();
  const router = useRouter();
  useEffect(() => {
    if (me && me.organisations.length === 1 && me.supportAccess.length === 0 && !me.isPlatformOwner) router.replace(`/orgs/${me.organisations[0]!.id}`);
  }, [me, router]);
  if (loading || !me) return <Loading />;
  return (
    <main className="mx-auto max-w-2xl space-y-8 px-4 py-12">
      <Logo markClassName="size-9" />
      <div className="flex items-end justify-between">
        <div>
          <h1 className="text-[28px] font-extrabold leading-tight">Hello, {me.displayName}</h1>
          <p className="mt-1 text-sm text-muted">Choose an organisation.</p>
        </div>
        <form action="/api/auth/logout" method="post" onSubmit={async (e) => { e.preventDefault(); await fetch("/api/auth/logout", { method: "POST" }); window.location.href = "/sign-in"; }}>
          <button className="text-sm text-muted hover:underline">Sign out</button>
        </form>
      </div>
      <Card>
        {me.organisations.length === 0 && me.supportAccess.length === 0 ? (
          <Empty title="You're not a member of any organisation yet">Ask an administrator to invite you.</Empty>
        ) : (
          <ul className="divide-y divide-line">
            {me.organisations.map((o) => (
              <li key={o.id}>
                <Link href={`/orgs/${o.id}`} className="flex items-center justify-between px-6 py-4 transition-colors hover:bg-subtle">
                  <span className="font-medium">{o.name}</span>
                  <span className="text-xs text-muted">{o.roles.map((r) => ROLE_LABELS[r] ?? r).join(", ")}</span>
                </Link>
              </li>
            ))}
            {me.supportAccess.map((o) => (
              <li key={o.id}>
                <Link href={`/orgs/${o.id}`} className="flex items-center justify-between px-6 py-4 transition-colors hover:bg-subtle">
                  <span className="font-medium">{o.name}</span>
                  <Badge tone="warn">Support access until {when(o.expiresAt)}</Badge>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
      {me.isPlatformOwner ? (
        <Card>
          <CardHeader title="Platform console" description="Organisations, health and onboarding." actions={<Link className="text-sm font-medium text-brand hover:underline" href="/platform">Open</Link>} />
        </Card>
      ) : null}
    </main>
  );
}
