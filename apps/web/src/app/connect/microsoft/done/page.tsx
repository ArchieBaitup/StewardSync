"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { CheckCircle2, CircleAlert } from "lucide-react";
import { Logo } from "@/components/logo";
import { Loading } from "@/components/ui/feedback";

const MESSAGES: Record<string, { ok: boolean; title: string; body: string }> = {
  connected: { ok: true, title: "Microsoft 365 is connected", body: "Thank you. StewardSync can now reach your tenant. You can close this page." },
  connected_untested: { ok: true, title: "Consent granted", body: "Microsoft can take a few minutes to finish setting up access. The organisation's administrator can test the connection in StewardSync shortly. You can close this page." },
  declined: { ok: false, title: "Consent wasn't granted", body: "Nothing was connected. If that was a mistake, open the link again and choose Accept." },
  mismatch: { ok: false, title: "That didn't match", body: "Consent came back from a different Microsoft tenant than the one you signed in to, so nothing was connected. Open the link again and use one account throughout." },
  taken: { ok: false, title: "Already connected elsewhere", body: "This Microsoft tenant is already connected to another organisation in StewardSync. Contact StewardSync support." },
  conflict: { ok: false, title: "A different tenant is already connected", body: "This organisation is already connected to another Microsoft tenant, so nothing was changed." },
  signin_failed: { ok: false, title: "Sign-in didn't complete", body: "Please open the link again and sign in with a work account." },
  expired: { ok: false, title: "This link has expired", body: "It may already have been used or withdrawn. Ask the person who sent it for a new one." },
};

function Done() {
  const status = useSearchParams().get("status") ?? "expired";
  const m = MESSAGES[status] ?? MESSAGES.expired!;
  const Icon = m.ok ? CheckCircle2 : CircleAlert;
  return (
    <main className="mx-auto flex min-h-screen max-w-xl flex-col justify-center px-6 py-12">
      <Logo className="mb-8" markClassName="size-9" />
      <Icon className={`size-10 ${m.ok ? "text-ok" : "text-warn"}`} aria-hidden />
      <h1 className="mt-4 text-[28px] font-extrabold leading-tight">{m.title}</h1>
      <p className="mt-2 text-sm text-muted">{m.body}</p>
    </main>
  );
}

export default function Page() {
  return <Suspense fallback={<Loading />}><Done /></Suspense>;
}
