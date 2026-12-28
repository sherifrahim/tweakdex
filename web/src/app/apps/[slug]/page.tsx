import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Code2, ExternalLink, Globe, Lock } from "lucide-react";
import { AppIcon } from "@/components/catalogue/app-icon";
import { NotConfigured } from "@/components/catalogue/empty-state";
import { RightsBadge } from "@/components/catalogue/rights-badge";
import { SaveButton } from "@/components/catalogue/save-button";
import { ReportForm } from "@/components/community/report-form";
import { VersionHistory } from "@/components/catalogue/version-history";
import { Badge } from "@/components/ui/badge";
import { getCurrentUser } from "@/lib/auth";
import { getAppBySlug } from "@/lib/catalogue/queries";
import { rightsPresentation } from "@/lib/rights";
import { formatDate } from "@/lib/utils";
import { slugSchema } from "@/lib/validation/catalogue";

type Props = { params: Promise<{ slug: string }> };

async function load(slugParam: string) {
  const slug = slugSchema.safeParse(slugParam);
  if (!slug.success) notFound();
  const { supabase, user } = await getCurrentUser();
  if (!supabase) return { configured: false as const };
  const app = await getAppBySlug(supabase, slug.data);
  if (!app) notFound();
  let saved = false;
  if (user) {
    const { data } = await supabase.from("favorites").select("app_id").eq("user_id", user.id).eq("app_id", app.id).maybeSingle();
    saved = Boolean(data);
  }
  return { configured: true as const, app, signedIn: Boolean(user), saved };
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const result = await load((await params).slug);
  if (!result.configured) return { title: "App" };
  return { title: result.app.name, description: result.app.subtitle ?? undefined };
}

export default async function AppPage({ params }: Props) {
  const result = await load((await params).slug);
  if (!result.configured) return <NotConfigured />;
  const { app, signedIn, saved } = result;
  const latest = app.versions[0];
  const offered = latest?.artifacts.find((a) => a.downloadable);
  const rights = rightsPresentation[app.rights_status];

  return (
    <article className="space-y-10">
      <header className="flex flex-col gap-6 sm:flex-row sm:items-center">
        <AppIcon name={app.name} src={app.icon_url} size="lg" />
        <div className="min-w-0 flex-1">
          <h1 className="font-display text-3xl font-semibold tracking-tight text-balance sm:text-4xl">{app.name}</h1>
          {app.subtitle ? <p className="mt-1 text-lg text-muted">{app.subtitle}</p> : null}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <RightsBadge status={app.rights_status} full />
            {app.categories.map((c) => (
              <Link key={c.slug} href={`/apps?category=${c.slug}` as `/apps?${string}`}>
                <Badge className="hover:text-foreground">{c.name}</Badge>
              </Link>
            ))}
          </div>
        </div>
        <div className="space-y-2 sm:w-56">
          {offered ? (
            <a
              href={`/api/v1/artifacts/${offered.id}/download`}
              className="flex h-12 w-full items-center justify-center rounded-full bg-accent font-medium text-accent-foreground hover:bg-accent-strong"
            >
              Get {latest?.version}
            </a>
          ) : (
            <div className="flex h-12 w-full items-center justify-center gap-2 rounded-full border text-sm text-muted">
              <Lock className="size-4" aria-hidden /> No download offered
            </div>
          )}
          {signedIn ? (
            <SaveButton appId={app.id} initiallySaved={saved} />
          ) : (
            <Link href={`/sign-in?next=/apps/${app.slug}` as `/sign-in?${string}`} className="block text-center text-sm text-accent hover:underline">
              Sign in to save
            </Link>
          )}
        </div>
      </header>

      <section className="rounded-card border bg-surface p-5">
        <h2 className="font-semibold tracking-tight">Distribution</h2>
        <p className="mt-1 text-sm text-muted">{rights.description}</p>
        {offered ? null : app.rights_status !== "unverified" ? (
          <p className="mt-2 text-sm text-muted">
            The latest package has not yet passed every check (rights verification, inspection and malware scanning).
          </p>
        ) : null}
      </section>

      <div className="grid gap-10 lg:grid-cols-[1fr_320px]">
        <div className="space-y-10">
          {app.description ? (
            <section>
              <h2 className="mb-3 font-display text-xl font-semibold tracking-tight">About</h2>
              <p className="whitespace-pre-line text-muted">{app.description}</p>
            </section>
          ) : null}
          <section>
            <h2 className="mb-4 font-display text-xl font-semibold tracking-tight">Version history</h2>
            <VersionHistory versions={app.versions} />
            {app.versionsNextCursor ? (
              <Link
                href={`/apps/${app.slug}/versions?cursor=${app.versionsNextCursor}` as `/apps/${string}`}
                className="mt-6 inline-flex h-11 items-center rounded-full border px-5 text-sm hover:bg-surface-raised"
              >
                Older versions
              </Link>
            ) : null}
          </section>
        </div>

        <aside className="space-y-3">
          <dl className="divide-y rounded-card border bg-surface text-sm">
            <Fact label="Developer" value={app.developer_name ?? "Unknown"} />
            <Fact label="Bundle ID" value={app.bundle_id} mono />
            <Fact label="Licence" value={app.license_spdx ?? "Not stated"} />
            <Fact label="Rights verified" value={app.rights_verified_at ? formatDate(app.rights_verified_at) : "No"} />
            <Fact label="Listed in" value={`${app.repositoryCount} ${app.repositoryCount === 1 ? "repository" : "repositories"}`} />
            <Fact label="Updated" value={formatDate(app.updated_at)} />
          </dl>
          <div className="flex flex-col gap-2">
            {app.source_code_url ? <OutLink href={app.source_code_url} icon={<Code2 className="size-4" />} label="Source code" /> : null}
            {app.homepage_url ? <OutLink href={app.homepage_url} icon={<Globe className="size-4" />} label="Website" /> : null}
          </div>
          {signedIn ? <ReportForm appId={app.id} /> : null}
        </aside>
      </div>
    </article>
  );
}

function Fact({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex items-start justify-between gap-4 px-4 py-3">
      <dt className="text-subtle">{label}</dt>
      <dd className={"min-w-0 text-right break-all " + (mono ? "font-mono text-xs leading-5" : "")}>{value}</dd>
    </div>
  );
}

function OutLink({ href, icon, label }: { href: string; icon: React.ReactNode; label: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer nofollow"
      className="flex h-11 items-center gap-2 rounded-xl border bg-surface px-4 text-sm hover:bg-surface-raised"
    >
      {icon}
      {label}
      <ExternalLink className="ml-auto size-4 text-subtle" aria-hidden />
    </a>
  );
}
