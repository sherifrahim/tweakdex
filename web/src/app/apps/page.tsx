import type { Metadata } from "next";
import Link from "next/link";
import { AppGrid } from "@/components/catalogue/app-card";
import { EmptyState, NotConfigured } from "@/components/catalogue/empty-state";
import { SearchForm } from "@/components/catalogue/search-form";
import { listCategories, searchApps } from "@/lib/catalogue/queries";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { catalogueQuerySchema, firstValues } from "@/lib/validation/catalogue";

export const metadata: Metadata = { title: "Catalogue" };

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default async function CataloguePage({ searchParams }: Props) {
  const raw = firstValues(await searchParams);
  // Unknown keys are ignored on the page; the API rejects them.
  const parsed = catalogueQuerySchema.safeParse({
    q: raw.q, category: raw.category, rights: raw.rights, cursor: raw.cursor, limit: raw.limit,
  });
  const supabase = await createSupabaseServerClient();

  if (!supabase) {
    return (
      <div className="space-y-6">
        <h1 className="font-display text-3xl font-semibold tracking-tight">Catalogue</h1>
        <NotConfigured />
      </div>
    );
  }

  const categories = await listCategories(supabase);
  if (!parsed.success) {
    return (
      <div className="space-y-6">
        <h1 className="font-display text-3xl font-semibold tracking-tight">Catalogue</h1>
        <SearchForm categories={categories} />
        <EmptyState title="That search is not valid">Check the filters and try again.</EmptyState>
      </div>
    );
  }

  const query = parsed.data;
  const page = await searchApps(supabase, query);
  const nextParams = new URLSearchParams();
  if (query.q) nextParams.set("q", query.q);
  if (query.category) nextParams.set("category", query.category);
  if (query.rights) nextParams.set("rights", query.rights);
  if (page.nextCursor) nextParams.set("cursor", page.nextCursor);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-3xl font-semibold tracking-tight">
          {query.q ? `Results for \u201c${query.q}\u201d` : "Catalogue"}
        </h1>
        <p className="mt-1 text-sm text-muted">Search covers names, developers, bundle IDs and descriptions.</p>
      </div>
      <SearchForm q={query.q} category={query.category} rights={query.rights} categories={categories} />
      {page.items.length === 0 ? (
        <EmptyState title="No apps match">Try fewer words or remove a filter.</EmptyState>
      ) : (
        <AppGrid apps={page.items} />
      )}
      {page.nextCursor ? (
        <div className="flex justify-center">
          <Link
            href={`/apps?${nextParams.toString()}` as `/apps?${string}`}
            className="inline-flex h-11 items-center rounded-full border px-6 text-sm font-medium hover:bg-surface-raised"
          >
            Load more
          </Link>
        </div>
      ) : null}
    </div>
  );
}
