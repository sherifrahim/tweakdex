import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { NotConfigured } from "@/components/catalogue/empty-state";
import { VersionHistory } from "@/components/catalogue/version-history";
import { getCurrentUser } from "@/lib/auth";
import { getAppRights, listVersions } from "@/lib/catalogue/queries";
import { firstValues, slugSchema, versionsQuerySchema } from "@/lib/validation/catalogue";

type Props = {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export const metadata: Metadata = { title: "Version history" };

/** Full version history of one app, 20 versions a page, newest first. */
export default async function VersionsPage({ params, searchParams }: Props) {
  const slug = slugSchema.safeParse((await params).slug);
  if (!slug.success) notFound();
  const query = versionsQuerySchema.safeParse(firstValues(await searchParams));
  if (!query.success) notFound();
  const { supabase } = await getCurrentUser();
  if (!supabase) return <NotConfigured />;
  const app = await getAppRights(supabase, slug.data);
  if (!app) notFound();
  const page = await listVersions(supabase, app, query.data);

  return (
    <article className="space-y-8">
      <header className="space-y-2">
        <Link href={`/apps/${app.slug}` as `/apps/${string}`} className="text-sm text-accent hover:underline">
          Back to the app
        </Link>
        <h1 className="font-display text-3xl font-semibold tracking-tight">Version history</h1>
      </header>
      <VersionHistory versions={page.items} firstIsLatest={!query.data.cursor} />
      <nav className="flex gap-3">
        {query.data.cursor ? (
          <Link
            href={`/apps/${app.slug}/versions` as `/apps/${string}`}
            className="inline-flex h-11 items-center rounded-full border px-5 text-sm hover:bg-surface-raised"
          >
            Newest
          </Link>
        ) : null}
        {page.nextCursor ? (
          <Link
            href={`/apps/${app.slug}/versions?cursor=${page.nextCursor}` as `/apps/${string}`}
            className="inline-flex h-11 items-center rounded-full border px-5 text-sm hover:bg-surface-raised"
          >
            Older versions
          </Link>
        ) : null}
      </nav>
    </article>
  );
}
