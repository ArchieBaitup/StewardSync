"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { Card, CardBody } from "@/components/ui/card";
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
    <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center px-4">
      <h1 className="mb-1 text-2xl font-semibold">StewardSync</h1>
      <p className="mb-6 text-sm text-muted">Sign in with your organisation account.</p>
      <Card>
        <CardBody className="space-y-3">
          {params.get("stepUp") ? <Alert tone="info">For your security, please sign in again to confirm that action.</Alert> : null}
          {error ? <Alert>{ERRORS[error] ?? "Sign-in failed. Please try again."}</Alert> : null}
          {providers.loading ? <Loading /> : null}
          {providers.data?.length === 0 ? <Alert tone="warn">No sign-in providers are configured on this platform yet.</Alert> : null}
          {providers.data?.map((p) => (
            <a key={p.id} href={`/api/auth/${encodeURIComponent(p.id)}/login?returnTo=${encodeURIComponent(safe)}`} className="flex h-10 w-full items-center justify-center rounded-md border border-line bg-surface text-sm font-medium hover:bg-bg">
              Continue with {p.label}
            </a>
          ))}
        </CardBody>
      </Card>
      <p className="mt-4 text-xs text-muted">Access is by invitation only. Accounts are never created from this page.</p>
    </main>
  );
}

export default function Page() {
  return (
    <Suspense fallback={<Loading />}>
      <SignIn />
    </Suspense>
  );
}
