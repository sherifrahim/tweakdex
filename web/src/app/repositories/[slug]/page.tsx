import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Mono, PageHeader, relativeTime, route } from "@/components/admin/ui";
import { NotConfigured } from "@/components/catalogue/empty-state";
import { RightsBadge } from "@/components/catalogue/rights-badge";
import { getPublicRepository } from "@/lib/repositories/queries";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { slugSchema } from "@/lib/validation/catalogue";

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return { title: `Repository ${(await params).slug}` };
}

export default async function RepositoryPage({ params }: Props) {
  const slug = slugSchema.safeParse((await params).slug);
  if (!slug.success) notFound();
  const supabase = await createSupabaseServerClient();
  if (!supabase) return <NotConfigured />;
  const result = await getPublicRepository(supabase, slug.data);
  if (!result) notFound();
  const { repository: repo, listings } = result;
  return (
    <div className="space-y-6">
      <PageHeader
        title={repo.name}
        description={<>{repo.description ?? "An AltStore-format source."} Synced {relativeTime(repo.last_synced_at)}.</>}
      />
      <p className="text-sm text-muted">
        Source <Mono>{repo.source_url}</Mono>. Apps marked metadata only have no verified redistribution rights. Tweakdex does not host or
        mirror packages from repositories.
      </p>
      <ul className="divide-y overflow-hidden rounded-card border bg-surface">
        {listings.length === 0 ? <li className="px-4 py-10 text-center text-sm text-muted">No apps listed.</li> : null}
        {listings.map((l) => (
          <li key={l.external_bundle_id} className="flex items-center gap-4 px-4 py-3">
            <div className="min-w-0 flex-1">
              {l.app ? (
                <Link href={route(`/apps/${l.app.slug}`)} className="truncate text-sm font-medium hover:underline">{l.external_name}</Link>
              ) : (
                <span className="truncate text-sm font-medium">{l.external_name}</span>
              )}
              <div className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-subtle">
                <Mono>{l.external_bundle_id}</Mono>
                {l.external_version ? <span>version {l.external_version}</span> : null}
                {l.external_payload?.developer ? <span>{l.external_payload.developer}</span> : null}
              </div>
            </div>
            {l.app ? <RightsBadge status={l.app.rights_status} /> : <RightsBadge status="unverified" />}
          </li>
        ))}
      </ul>
    </div>
  );
}
