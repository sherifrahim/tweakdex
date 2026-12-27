import Link from "next/link";
import { List, Mono, PageHeader, Row, StatusPill, relativeTime } from "@/components/admin/ui";
import { listRepositories, personLabel } from "@/lib/admin/queries";
import { requireStaffPage } from "@/lib/auth";
import { firstValues } from "@/lib/validation/catalogue";

export const metadata = { title: "Repositories" };

const statuses = ["pending", "active", "failing", "paused", "rejected"] as const;
type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default async function RepositoriesPage({ searchParams }: Props) {
  const { supabase } = await requireStaffPage("moderator", "/admin/repositories");
  const raw = firstValues(await searchParams).status;
  const status = (statuses as readonly string[]).includes(raw ?? "") ? raw : undefined;
  const all = await listRepositories(supabase);
  const repositories = status ? all.filter((r) => r.status === status) : all;
  return (
    <div className="space-y-5">
      <PageHeader
        title="Repositories"
        description="AltStore-format sources. The crawler reads metadata and links only. It never downloads or stores packages."
      />
      <div className="flex flex-wrap gap-2">
        <Link href="/admin/repositories" className={"rounded-full border px-3 py-1 text-sm " + (!status ? "bg-surface-raised" : "text-muted")}>All</Link>
        {statuses.map((s) => (
          <Link key={s} href={{ pathname: "/admin/repositories", query: { status: s } }} className={"rounded-full border px-3 py-1 text-sm " + (status === s ? "bg-surface-raised" : "text-muted")}>
            {s} ({all.filter((r) => r.status === s).length})
          </Link>
        ))}
      </div>
      <List empty="No repositories here.">
        {repositories.map((r) => (
          <Row
            key={r.id}
            href={`/admin/repositories/${r.id}`}
            title={r.name}
            meta={
              <>
                <Mono>{r.source_url}</Mono>
                <span>{r.app_count} apps</span>
                <span>synced {relativeTime(r.last_synced_at)}</span>
                {r.owner ? <span>by {personLabel(r.owner)}</span> : null}
              </>
            }
            trailing={<><StatusPill status={r.last_sync_status} /><StatusPill status={r.status} /></>}
          />
        ))}
      </List>
    </div>
  );
}
