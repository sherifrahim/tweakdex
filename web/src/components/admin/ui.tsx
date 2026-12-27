import type { Route } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** typedRoutes cannot see dynamic admin paths built at runtime. Every caller passes a same-site path. */
export function route(path: string): Route {
  return path as Route;
}

export function PageHeader({ title, description, actions }: { title: string; description?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <h1 className="font-display text-2xl font-semibold tracking-tight sm:text-3xl">{title}</h1>
        {description ? <p className="mt-1 max-w-2xl text-sm text-muted">{description}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
    </div>
  );
}

const tones = {
  neutral: "border-border bg-surface-raised text-muted",
  good: "border-open/30 bg-open/10 text-open",
  info: "border-authorized/30 bg-authorized/10 text-authorized",
  warn: "border-unverified/30 bg-unverified/10 text-unverified",
  bad: "border-danger/30 bg-danger/10 text-danger",
  accent: "border-accent/30 bg-accent/10 text-accent",
} as const;

export type Tone = keyof typeof tones;

const statusTone: Record<string, Tone> = {
  approved: "good", active: "good", succeeded: "good", resolved: "good", clean: "good", published: "good", ok: "good",
  open_source: "good",
  authorized_modified: "info", in_review: "info", running: "info", triaged: "info", ready: "info", scanning: "info",
  inspecting: "info",
  submitted: "accent", queued: "accent", pending: "accent", open: "accent", quarantined: "accent",
  unverified: "warn", paused: "warn", draft: "warn", not_modified: "neutral", suspicious: "warn", failing: "warn",
  rejected: "bad", removed: "bad", failed: "bad", flagged: "bad", malicious: "bad", error: "bad",
  dismissed: "neutral", withdrawn: "neutral", cancelled: "neutral",
};

export function Pill({ children, tone = "neutral", className }: { children: ReactNode; tone?: Tone; className?: string }) {
  return (
    <span className={cn("inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium whitespace-nowrap", tones[tone], className)}>
      {children}
    </span>
  );
}

export function StatusPill({ status }: { status: string | null | undefined }) {
  if (!status) return null;
  return <Pill tone={statusTone[status] ?? "neutral"}>{status.replaceAll("_", " ")}</Pill>;
}

export function Panel({ title, children, className, actions }: { title?: string; children: ReactNode; className?: string; actions?: ReactNode }) {
  return (
    <section className={cn("rounded-card border bg-surface", className)}>
      {title ? (
        <div className="flex items-center justify-between gap-3 border-b px-5 py-3">
          <h2 className="text-sm font-semibold tracking-tight">{title}</h2>
          {actions}
        </div>
      ) : null}
      <div className="p-5">{children}</div>
    </section>
  );
}

/** A list row that stays readable on an iPhone: title line, meta line, and an optional trailing area. */
export function Row({ href, title, meta, trailing }: { href?: string; title: ReactNode; meta?: ReactNode; trailing?: ReactNode }) {
  const body = (
    <div className="flex items-center gap-4 px-4 py-3">
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-medium">{title}</div>
        {meta ? <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-subtle">{meta}</div> : null}
      </div>
      {trailing ? <div className="flex shrink-0 items-center gap-2">{trailing}</div> : null}
    </div>
  );
  return href ? (
    <Link href={route(href)} className="block hover:bg-surface-raised/60">
      {body}
    </Link>
  ) : (
    body
  );
}

export function List({ children, empty }: { children: ReactNode; empty?: string }) {
  const items = Array.isArray(children) ? children.filter(Boolean) : children ? [children] : [];
  if (items.length === 0) {
    return <div className="rounded-card border border-dashed px-4 py-10 text-center text-sm text-muted">{empty ?? "Nothing here."}</div>;
  }
  return <div className="divide-y overflow-hidden rounded-card border bg-surface">{children}</div>;
}

export function Facts({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className="divide-y rounded-card border bg-surface text-sm">
      {items.map(([label, value]) => (
        <div key={label} className="flex items-start justify-between gap-4 px-4 py-2.5">
          <dt className="shrink-0 text-subtle">{label}</dt>
          <dd className="min-w-0 text-right break-words">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Mono({ children }: { children: ReactNode }) {
  return <span className="font-mono text-xs break-all">{children}</span>;
}

export function relativeTime(iso: string | null | undefined, now: number = Date.now()): string {
  if (!iso) return "never";
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return "unknown";
  const seconds = Math.round((now - then) / 1000);
  const future = seconds < 0;
  const s = Math.abs(seconds);
  const [value, unit] =
    s < 60 ? [s, "s"] : s < 3600 ? [Math.round(s / 60), "m"] : s < 86400 ? [Math.round(s / 3600), "h"] : [Math.round(s / 86400), "d"];
  return future ? `in ${value}${unit}` : `${value}${unit} ago`;
}
