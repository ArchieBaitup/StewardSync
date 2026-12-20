"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { Logo, Mark } from "@/components/logo";
import { Alert, Loading } from "@/components/ui/feedback";
import { useApi } from "@/lib/hooks";

const ERRORS: Record<string, string> = {
  expired: "Your sign-in took too long. Please try again.",
  failed: "We couldn't complete the sign-in. Please try again.",
  not_invited: "Your account hasn't been invited to StewardSync. Ask your organisation's administrator for an invitation.",
  disabled: "Your StewardSync access has been turned off.",
};

function SignIn() {
  const params = useSearchParams();
  const providers = useApi<{ id: string; label: string }[]>("/auth/providers");
  const error = params.get("error");
  const returnTo = params.get("returnTo") ?? "/";
  const safe = returnTo.startsWith("/") && !returnTo.startsWith("//") ? returnTo : "/";
  return (
    <main className="grid min-h-screen lg:grid-cols-[1.1fr_1fr]">
      <section className="relative hidden overflow-hidden bg-[#0f5c4d] p-12 text-white lg:flex lg:flex-col lg:justify-between" aria-hidden>
        <BrandPattern />
        <div className="relative flex items-center gap-3">
          <Mark className="size-10 ring-1 ring-white/20 rounded-[10px]" title="" />
          <span className="font-display text-xl font-bold tracking-tight">StewardSync</span>
        </div>
        <div className="relative max-w-md">
          <p className="font-display text-[44px] font-extrabold leading-[1.05] tracking-tight">The right access for every volunteer. Automatically.</p>
          <p className="mt-4 text-base leading-relaxed text-white/75">StewardSync keeps Microsoft 365 and Google Workspace in step with CharitySuite and ChurchSuite. Review each change before it happens, or let it run on its own.</p>
        </div>
        <p className="relative text-xs text-white/60">UK hosted · Invite-only access · Every change audited</p>
      </section>
      <section className="flex flex-col justify-center px-6 py-12 sm:px-12">
        <div className="mx-auto w-full max-w-sm">
          <Logo className="mb-10 lg:hidden" markClassName="size-9" />
          <h1 className="text-[28px] font-extrabold leading-tight">Welcome back</h1>
          <p className="mb-8 mt-2 text-sm text-muted">Sign in with your organisation account.</p>
          <div className="space-y-3">
            {params.get("stepUp") ? <Alert tone="info">For your security, please sign in again to confirm that action.</Alert> : null}
            {error ? <Alert>{ERRORS[error] ?? "Sign-in failed. Please try again."}</Alert> : null}
            {providers.loading ? <Loading /> : null}
            {providers.data?.length === 0 ? <Alert tone="warn">No sign-in providers are configured on this platform yet.</Alert> : null}
            {providers.data?.map((p) => (
              <a key={p.id} href={`/api/auth/${encodeURIComponent(p.id)}/login?returnTo=${encodeURIComponent(safe)}`} className="flex h-12 w-full items-center justify-center gap-3 rounded-xl border border-line bg-surface text-sm font-semibold shadow-[var(--shadow-card)] transition-colors hover:border-brand/40 hover:bg-subtle">
                <ProviderIcon id={p.id} />
                Continue with {p.label}
              </a>
            ))}
          </div>
          <p className="mt-8 text-xs leading-relaxed text-muted">Access is by invitation only. Accounts are never created from this page.</p>
        </div>
      </section>
    </main>
  );
}

/** Brand pattern: the mark's arc, repeated as quiet rings. */
function BrandPattern() {
  return (
    <svg className="absolute -right-24 -top-24 h-[640px] w-[640px] text-white/[0.07]" viewBox="0 0 640 640" fill="none">
      {[80, 150, 220, 290].map((r) => <circle key={r} cx="400" cy="240" r={r} stroke="currentColor" strokeWidth="28" />)}
      <circle cx="440" cy="530" r="22" fill="#F2A541" />
    </svg>
  );
}

function ProviderIcon({ id }: { id: string }) {
  if (id === "entra")
    return (
      <svg viewBox="0 0 21 21" className="size-[18px]" aria-hidden><rect x="1" y="1" width="9" height="9" fill="#f25022" /><rect x="11" y="1" width="9" height="9" fill="#7fba00" /><rect x="1" y="11" width="9" height="9" fill="#00a4ef" /><rect x="11" y="11" width="9" height="9" fill="#ffb900" /></svg>
    );
  if (id === "google")
    return (
      <svg viewBox="0 0 48 48" className="size-[18px]" aria-hidden><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9 3.6l6.7-6.7C35.6 2.4 30.2 0 24 0 14.6 0 6.6 5.4 2.7 13.2l7.8 6.1C12.4 13.6 17.7 9.5 24 9.5z"/><path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.6 3-2.3 5.5-4.8 7.2l7.5 5.8c4.4-4.1 7.1-10.1 7.1-17.5z"/><path fill="#FBBC05" d="M10.5 28.7c-.5-1.5-.8-3-.8-4.7s.3-3.2.8-4.7l-7.8-6.1C1 16.6 0 20.2 0 24s1 7.4 2.7 10.8l7.8-6.1z"/><path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.5-5.8c-2.1 1.4-4.8 2.3-8.4 2.3-6.3 0-11.6-4.1-13.5-9.8l-7.8 6.1C6.6 42.6 14.6 48 24 48z"/></svg>
    );
  return <span className="size-[18px] rounded-full bg-brand" aria-hidden />;
}

export default function Page() {
  return (
    <Suspense fallback={<Loading />}>
      <SignIn />
    </Suspense>
  );
}
