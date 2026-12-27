import Link from "next/link";
import { ArrowRight, ScanSearch, ShieldCheck, Waypoints } from "lucide-react";
import { AppGrid } from "@/components/catalogue/app-card";
import { EmptyState, NotConfigured } from "@/components/catalogue/empty-state";
import { SearchForm } from "@/components/catalogue/search-form";
import { site } from "@/config/site";
import { featuredApps, listCategories, recentApps } from "@/lib/catalogue/queries";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const pillars = [
  { icon: ShieldCheck, title: "Rights first", body: "Packages are served only when redistribution rights are verified. Everything else is listed as metadata." },
  { icon: ScanSearch, title: "Static inspection", body: "Every IPA is hashed and inspected for signing, entitlements and encryption. Nothing uploaded is ever executed." },
  { icon: Waypoints, title: "Open repositories", body: "Repository sources are synced and cross-referenced, so one app shows every place it is published." },
];

export default async function HomePage() {
  const supabase = await createSupabaseServerClient();
  const [featured, recent, categories] = supabase
    ? await Promise.all([featuredApps(supabase), recentApps(supabase), listCategories(supabase)])
    : [[], [], []];

  return (
    <div className="space-y-14">
      <section className="pt-6 sm:pt-12">
        <p className="text-sm font-medium text-accent">Free, forever, for browsing</p>
        <h1 className="mt-3 max-w-3xl font-display text-4xl leading-[1.05] font-semibold tracking-tight text-balance sm:text-6xl">
          Find iOS apps you can trust where they came from.
        </h1>
        <p className="mt-4 max-w-2xl text-lg text-muted text-pretty">{site.tagline}</p>
        <div className="mt-8 max-w-3xl">
          <SearchForm categories={categories} />
        </div>
      </section>

      {!supabase ? (
        <NotConfigured />
      ) : (
        <>
          {featured.length > 0 ? (
            <section aria-labelledby="featured">
              <SectionHeading id="featured" title="Featured" href="/apps" />
              <AppGrid apps={featured} />
            </section>
          ) : null}
          <section aria-labelledby="recent">
            <SectionHeading id="recent" title="Recently updated" href="/apps" />
            {recent.length > 0 ? (
              <AppGrid apps={recent} />
            ) : (
              <EmptyState title="No apps have been approved yet">
                Apps appear here once a moderator approves them.
              </EmptyState>
            )}
          </section>
        </>
      )}

      <section className="grid gap-3 sm:grid-cols-3">
        {pillars.map(({ icon: Icon, title, body }) => (
          <div key={title} className="rounded-card border bg-surface p-5">
            <Icon className="size-5 text-accent" aria-hidden />
            <h2 className="mt-3 font-semibold tracking-tight">{title}</h2>
            <p className="mt-1 text-sm text-muted">{body}</p>
          </div>
        ))}
      </section>
    </div>
  );
}

function SectionHeading({ id, title, href }: { id: string; title: string; href: "/apps" }) {
  return (
    <div className="mb-4 flex items-end justify-between">
      <h2 id={id} className="font-display text-2xl font-semibold tracking-tight">
        {title}
      </h2>
      <Link href={href} className="inline-flex items-center gap-1 text-sm text-accent hover:underline">
        See all <ArrowRight className="size-4" aria-hidden />
      </Link>
    </div>
  );
}
