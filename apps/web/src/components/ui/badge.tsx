import { cn } from "@/lib/cn";

const tones = {
  neutral: "bg-subtle text-muted border-line",
  ok: "bg-ok/10 text-ok border-ok/20",
  warn: "bg-warn/10 text-warn border-warn/20",
  bad: "bg-bad/10 text-bad border-bad/20",
  brand: "bg-brand/10 text-brand border-brand/20",
} as const;

export function Badge({ tone = "neutral", children, className }: { tone?: keyof typeof tones; children: React.ReactNode; className?: string }) {
  return <span className={cn("inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-semibold", tones[tone], className)}>{children}</span>;
}

export function statusTone(s: string | null | undefined): keyof typeof tones {
  switch (s) {
    case "ok":
    case "completed":
    case "applied":
    case "active":
    case "approved":
      return "ok";
    case "partial":
    case "held":
    case "awaiting_approval":
    case "pending":
    case "suggested":
    case "degraded":
    case "queued":
    case "running":
      return "warn";
    case "failed":
    case "error":
    case "rejected":
    case "suspended":
      return "bad";
    default:
      return "neutral";
  }
}
