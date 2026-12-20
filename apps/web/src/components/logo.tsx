import { cn } from "@/lib/cn";

/** The StewardSync mark: an S drawn as one stroke, with the amber "steward" node. */
export function Mark({ className, title = "StewardSync" }: { className?: string; title?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={cn("size-8 shrink-0", className)} role="img" aria-label={title}>
      <rect width="64" height="64" rx="16" fill="#0F5C4D" />
      <path d="M40.66 17A10 10 0 1 0 32 32a10 10 0 1 1-8.66 15" fill="none" stroke="#FFFFFF" strokeWidth="6.5" strokeLinecap="round" />
      <circle cx="41.4" cy="26.2" r="3.6" fill="#F2A541" />
    </svg>
  );
}

export function Wordmark({ className }: { className?: string }) {
  return (
    <span className={cn("font-display text-lg font-bold tracking-tight text-ink", className)}>
      Steward<span className="text-[#0F5C4D] dark:text-[#4CC3A0]">Sync</span>
    </span>
  );
}

export function Logo({ className, markClassName }: { className?: string; markClassName?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2.5", className)}>
      <Mark className={markClassName} />
      <Wordmark />
    </span>
  );
}
