import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { saveSettingsAction } from "@/app/notifications/actions";
import { PushToggle } from "@/components/library/push-toggle";
import { ActionForm, SubmitButton } from "@/components/admin/action-form";
import { Checkbox, Field, Select } from "@/components/admin/fields";
import { route } from "@/components/admin/ui";
import { AppIcon } from "@/components/catalogue/app-icon";
import { EmptyState, NotConfigured } from "@/components/catalogue/empty-state";
import { RightsBadge } from "@/components/catalogue/rights-badge";
import { Button } from "@/components/ui/button";
import { getCurrentUser } from "@/lib/auth";
import { getNotificationSettings, listLibrary, type LibraryEntry } from "@/lib/library/queries";
import { formatDate } from "@/lib/utils";

export const metadata: Metadata = { title: "Library" };

export default async function LibraryPage() {
  const { supabase, user } = await getCurrentUser();
  if (!supabase) return <NotConfigured />;
  if (!user) redirect("/sign-in?next=/library");
  const [entries, settings] = await Promise.all([listLibrary(supabase, user.id), getNotificationSettings(supabase, user.id)]);
  const updated = entries.filter((e) => e.unread > 0 || e.updatedSinceSaved);
  const rest = entries.filter((e) => !(e.unread > 0 || e.updatedSinceSaved));

  return (
    <div className="space-y-8">
      <div className="flex items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-semibold tracking-tight">Your library</h1>
          <p className="mt-1 text-sm text-muted">{user.email}</p>
        </div>
        <form action="/auth/sign-out" method="post">
          <Button type="submit" variant="ghost" size="sm">
            Sign out
          </Button>
        </form>
      </div>

      {entries.length === 0 ? (
        <EmptyState
          title="Nothing saved yet"
          action={
            <Button asChild>
              <Link href="/apps">Browse the catalogue</Link>
            </Button>
          }
        >
          Save apps from their pages to follow new versions.
        </EmptyState>
      ) : (
        <>
          {updated.length > 0 ? (
            <section className="space-y-3">
              <h2 className="font-display text-xl font-semibold tracking-tight">Updated since you saved</h2>
              <LibraryList entries={updated} highlight />
            </section>
          ) : null}
          <section className="space-y-3">
            <h2 className="font-display text-xl font-semibold tracking-tight">{updated.length > 0 ? "Everything else" : "Saved apps"}</h2>
            <LibraryList entries={rest} />
          </section>
        </>
      )}

      <section className="max-w-xl space-y-3 rounded-card border bg-surface p-5">
        <h2 className="font-semibold tracking-tight">Notifications</h2>
        <ActionForm action={saveSettingsAction}>
          <Checkbox name="in_app" label="Tell me here when a saved app has a new version" defaultChecked={settings.in_app} />
          <Field label="Email digest" hint="Emails start once mail delivery is set up for this site.">
            <Select name="email_digest" defaultValue={settings.email_digest}>
              <option value="off">Off</option>
              <option value="daily">Daily</option>
              <option value="weekly">Weekly</option>
            </Select>
          </Field>
          <SubmitButton variant="secondary" size="sm">Save</SubmitButton>
        </ActionForm>
        <div className="border-t pt-3">
          <PushToggle />
        </div>
      </section>
    </div>
  );
}

function LibraryList({ entries, highlight = false }: { entries: LibraryEntry[]; highlight?: boolean }) {
  if (entries.length === 0) return <p className="text-sm text-muted">Nothing else.</p>;
  return (
    <ul className="divide-y overflow-hidden rounded-card border bg-surface">
      {entries.map(({ app, latest, unread, saved_at }) => (
        <li key={app.id}>
          <Link href={route(`/apps/${app.slug}`)} className="flex items-center gap-4 px-4 py-3 hover:bg-surface-raised/60">
            <AppIcon name={app.name} src={app.icon_url} size="sm" />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span className="truncate font-medium">{app.name}</span>
                {highlight ? <span className="rounded-full bg-accent/15 px-2 text-[11px] font-semibold text-accent">New version</span> : null}
              </div>
              <div className="mt-0.5 truncate text-xs text-subtle">
                {latest ? `Latest ${latest.version}${latest.released_at ? `, ${formatDate(latest.released_at)}` : ""}` : "No versions recorded"}
                {" · "}saved {formatDate(saved_at)}
                {unread > 0 ? ` · ${unread} unread` : ""}
              </div>
            </div>
            <RightsBadge status={app.rights_status} />
          </Link>
        </li>
      ))}
    </ul>
  );
}
