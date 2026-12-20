import { cva, type VariantProps } from "class-variance-authority";
import type { ButtonHTMLAttributes } from "react";
import { cn } from "@/lib/cn";

const button = cva(
  "inline-flex items-center justify-center gap-2 rounded-lg text-sm font-semibold transition-[background-color,box-shadow,transform] active:translate-y-px disabled:pointer-events-none disabled:opacity-50 whitespace-nowrap",
  {
    variants: {
      variant: {
        primary: "bg-brand text-brand-ink shadow-[inset_0_1px_0_rgb(255_255_255/0.12),0_1px_2px_rgb(0_0_0/0.12)] hover:bg-brand/90",
        secondary: "border border-line bg-surface shadow-[0_1px_2px_rgb(0_0_0/0.04)] hover:bg-subtle",
        danger: "bg-bad text-white hover:bg-bad/90",
        ghost: "text-muted hover:bg-subtle hover:text-ink",
      },
      size: { sm: "h-8 px-3 text-[13px]", md: "h-9 px-4", lg: "h-11 px-5" },
    },
    defaultVariants: { variant: "secondary", size: "md" },
  },
);

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof button> {
  pending?: boolean;
}

export function Button({ className, variant, size, pending, disabled, children, type = "button", ...props }: ButtonProps) {
  return (
    <button type={type} className={cn(button({ variant, size }), className)} disabled={disabled || pending} aria-busy={pending || undefined} {...props}>
      {pending ? <span className="size-3 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden /> : null}
      {children}
    </button>
  );
}
