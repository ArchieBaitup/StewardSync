"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { ShieldCheck } from "lucide-react";
import { Logo } from "@/components/logo";
import { Card, CardBody } from "@/components/ui/card";
import { Alert, Loading } from "@/components/ui/feedback";
import { useApi } from "@/lib/hooks";

interface LinkInfo { organisation: string; expiresAt: string; clientId: string; permissions: Record<string, string[]>; startUrl: string }

/** Plain-English summary of each permission group, in the order admins care about. */
const GROUPS: { key: string; title: string; what: string }[] = [
  { key: "core", title: "Accounts, groups and licences", what: "Create and update volunteer accounts, add them to groups and assign licences. Accounts are disabled, never deleted." },
  { key: "photos", title: "Profile photos", what: "Copy photos from your source system, if you turn it on." },
  { key: "mfa", title: "Sign-in methods", what: "Let your helpdesk reset MFA and issue temporary access passes." },
  { key: "calendar", title: "Calendars", what: "Put each person's rota into their calendar, if you turn it on." },
  { key: "exchange", title: "Exchange", what: "Manage email aliases and distribution lists, if you turn it on." },
  { key: "onedrive", title: "OneDrive", what: "Prepare OneDrive for new accounts, if you turn it on." },
];

function Connect() {
  const t = useSearchParams().get("t") ?? "";
  const d = useApi<LinkInfo>(t ? `/connect/m365/link/${encodeURIComponent(t)}` : null);
  return (
    <main className="mx-auto flex min-h-screen max-w-xl flex-col justify-center px-6 py-12">
      <Logo className="mb-8" markClassName="size-9" />
      {!t ? <Alert>This link is incomplete. Open the full link you were sent.</Alert> : d.error ? <Alert>{d.error.message}</Alert> : !d.data ? <Loading /> : (
        <>
          <h1 className="text-[28px] font-extrabold leading-tight">Connect Microsoft 365 for {d.data.organisation}</h1>
          <p className="mt-2 text-sm text-muted">
            {d.data.organisation} uses StewardSync to give volunteers the right Microsoft 365 access. A Global Administrator (or Privileged Role Administrator) of your Microsoft 365 tenant needs to approve StewardSync once.
          </p>
          <Card className="mt-6">
            <CardBody className="space-y-4 text-sm">
              <p className="flex items-center gap-2 font-medium"><ShieldCheck className="size-4 text-brand" aria-hidden /> What you&apos;re approving</p>
              <ul className="space-y-3">
                {GROUPS.filter((g) => d.data!.permissions[g.key]?.length).map((g) => (
                  <li key={g.key}>
                    <span className="font-medium">{g.title}.</span> <span className="text-muted">{g.what}</span>
                    <span className="mt-0.5 block font-mono text-[11px] text-muted">{d.data!.permissions[g.key]!.join(", ")}</span>
                  </li>
                ))}
              </ul>
              <p className="text-xs text-muted">You can remove access at any time in Microsoft Entra admin center → Enterprise applications → StewardSync. App ID <span className="font-mono select-all">{d.data.clientId}</span>.</p>
            </CardBody>
          </Card>
          <ol className="mt-6 list-decimal space-y-1 pl-5 text-sm text-muted">
            <li>Sign in with your Microsoft 365 administrator account.</li>
            <li>Review the permissions Microsoft shows and choose <span className="font-medium text-ink">Accept</span>.</li>
            <li>You&apos;ll come back here when it&apos;s done.</li>
          </ol>
          <a href={d.data.startUrl} className="mt-6 inline-flex h-11 items-center justify-center rounded-lg bg-brand px-5 font-semibold text-brand-ink shadow-card hover:opacity-95">Continue to Microsoft</a>
          <p className="mt-3 text-xs text-muted">This link works once and expires {new Date(d.data.expiresAt).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}.</p>
        </>
      )}
    </main>
  );
}

export default function Page() {
  return <Suspense fallback={<Loading />}><Connect /></Suspense>;
}
