import type { Metadata } from "next";
import Link from "next/link";
import { NotConfigured } from "@/components/catalogue/empty-state";
import { listCategories } from "@/lib/catalogue/queries";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Categories" };

export default async function CategoriesPage() {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return <NotConfigured />;
  const categories = await listCategories(supabase);
  return (
    <div className="space-y-6">
      <h1 className="font-display text-3xl font-semibold tracking-tight">Categories</h1>
      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {categories.map((c) => (
          <li key={c.id}>
            <Link
              href={`/apps?category=${c.slug}` as `/apps?${string}`}
              className="block h-full rounded-card border bg-surface p-5 transition-colors hover:border-accent/40 hover:bg-surface-raised"
            >
              <h2 className="font-semibold tracking-tight">{c.name}</h2>
              {c.description ? <p className="mt-1 text-sm text-muted">{c.description}</p> : null}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
