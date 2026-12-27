import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader, relativeTime, route } from "@/components/admin/ui";
import { EmptyState, NotConfigured } from "@/components/catalogue/empty-state";
import { listPublicRepositories } from "@/lib/repositories/queries";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Repositories" };

export default async function RepositoriesPage() {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return <NotConfigured />;
  const repositories = await listPublicRepositories(supabase);
  return (
    <div className="space-y-6">
      <PageHeader
        title="Repositories"
        description="Sources reviewed by staff and read for metadata. Being listed here is not a statement that a package may be redistributed."
      />
      {repositories.length === 0 ? (
        <EmptyState title="No repositories yet" action={<Link className="text-sm text-accent hover:underline" href="/submit">Suggest one</Link>}>
          Approved sources appear here after their first sync.
        </EmptyState>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2">
          {repositories.map((r) => (
            <li key={r.id}>
              <Link href={route(`/repositories/${r.slug}`)} className="block h-full rounded-card border bg-surface p-5 hover:bg-surface-raised/60">
                <div className="font-semibold tracking-tight">{r.name}</div>
                {r.description ? <p className="mt-1 line-clamp-2 text-sm text-muted">{r.description}</p> : null}
                <div className="mt-3 text-xs text-subtle">
                  {r.app_count} {r.app_count === 1 ? "app" : "apps"} · synced {relativeTime(r.last_synced_at)}
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
