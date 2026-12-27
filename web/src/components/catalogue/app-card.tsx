import Link from "next/link";
import { ChevronRight } from "lucide-react";
import type { AppSummary } from "@/lib/catalogue/queries";
import { AppIcon } from "./app-icon";
import { RightsBadge } from "./rights-badge";

export function AppCard({ app }: { app: AppSummary }) {
  return (
    <Link
      href={`/apps/${app.slug}`}
      className="group flex items-center gap-4 rounded-card border bg-surface p-4 transition-colors hover:border-accent/40 hover:bg-surface-raised active:bg-surface-raised"
    >
      <AppIcon name={app.name} src={app.icon_url} />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <h3 className="truncate font-semibold tracking-tight">{app.name}</h3>
        </div>
        <p className="truncate text-sm text-muted">{app.subtitle ?? app.developer_name ?? "\u00a0"}</p>
        <div className="mt-2">
          <RightsBadge status={app.rights_status} />
        </div>
      </div>
      <ChevronRight className="size-5 shrink-0 text-subtle transition-transform group-hover:translate-x-0.5" aria-hidden />
    </Link>
  );
}

export function AppGrid({ apps }: { apps: AppSummary[] }) {
  return (
    <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {apps.map((app) => (
        <li key={app.id}>
          <AppCard app={app} />
        </li>
      ))}
    </ul>
  );
}
