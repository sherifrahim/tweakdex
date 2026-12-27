import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

export const badgeVariants = cva(
  "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium uppercase tracking-wide [&_svg]:size-3",
  {
    variants: {
      tone: {
        neutral: "border-border bg-surface-raised text-muted",
        accent: "border-accent/30 bg-accent/10 text-accent",
        open: "border-open/30 bg-open/10 text-open",
        authorized: "border-authorized/30 bg-authorized/10 text-authorized",
        unverified: "border-unverified/30 bg-unverified/10 text-unverified",
        danger: "border-danger/30 bg-danger/10 text-danger",
      },
    },
    defaultVariants: { tone: "neutral" },
  },
);

export type BadgeProps = ComponentProps<"span"> & VariantProps<typeof badgeVariants>;

export function Badge({ className, tone, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ tone }), className)} {...props} />;
}
