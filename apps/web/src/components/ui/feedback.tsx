"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { cn } from "@/lib/cn";

export function Alert({ tone = "bad", children }: { tone?: "bad" | "warn" | "ok" | "info"; children: ReactNode }) {
  const c = { bad: "border-bad/30 bg-bad/5 text-bad", warn: "border-warn/30 bg-warn/5 text-warn", ok: "border-ok/30 bg-ok/5 text-ok", info: "border-brand/30 bg-brand/5 text-brand" }[tone];
  return <div role={tone === "bad" ? "alert" : "status"} className={cn("rounded-xl border px-4 py-3 text-sm leading-relaxed", c)}>{children}</div>;
}

export function Loading({ label = "Loading" }: { label?: string }) {
  return <p className="flex items-center justify-center gap-2 py-8 text-sm text-muted"><span className="size-3.5 animate-spin rounded-full border-2 border-brand border-t-transparent motion-reduce:animate-none" aria-hidden />{label}…</p>;
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="py-12 text-center">
      <p className="font-display text-base font-bold">{title}</p>
      {children ? <div className="mt-1 text-sm text-muted">{children}</div> : null}
    </div>
  );
}

/** A modal built on <dialog>, so focus handling and Escape come from the browser. */
export function Dialog({ open, onClose, title, children, footer }: { open: boolean; onClose: () => void; title: string; children: ReactNode; footer?: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog ref={ref} onClose={onClose} className="w-full max-w-lg rounded-card border border-line bg-surface p-0 text-ink shadow-[var(--shadow-pop)] backdrop:bg-[#0c1211]/40 backdrop:backdrop-blur-sm">
      <div className="border-b border-line px-5 py-4">
        <h2 className="text-base font-bold">{title}</h2>
      </div>
      <div className="space-y-4 px-5 py-4">{children}</div>
      {footer ? <div className="flex justify-end gap-2 border-t border-line px-5 py-3">{footer}</div> : null}
    </dialog>
  );
}
