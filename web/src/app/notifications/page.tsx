import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { markAllReadAction } from "@/app/notifications/actions";
import { ActionForm, SubmitButton } from "@/components/admin/action-form";
import { PageHeader, relativeTime, route } from "@/components/admin/ui";
import { AppIcon } from "@/components/catalogue/app-icon";
import { EmptyState, NotConfigured } from "@/components/catalogue/empty-state";
import { Button } from "@/components/ui/button";
import { getCurrentUser } from "@/lib/auth";
import { listNotifications } from "@/lib/library/queries";
import { firstValues } from "@/lib/validation/catalogue";
import { notificationsQuerySchema } from "@/lib/validation/library";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Notifications" };

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default async function NotificationsPage({ searchParams }: Props) {
  const { supabase, user } = await getCurrentUser();
  if (!supabase) return <NotConfigured />;
  if (!user) redirect("/sign-in?next=/notifications");
  const raw = firstValues(await searchParams);
  const parsed = notificationsQuerySchema.safeParse({ before: raw.before, unread: raw.unread, limit: raw.limit });
  const query = parsed.success ? parsed.data : { limit: 30 };
  const { items, nextBefore } = await listNotifications(supabase, user.id, {
    before: "before" in query ? query.before : undefined,
    limit: query.limit,
  });
  const unread = items.filter((n) => !n.read_at).length;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Notifications"
        description="New versions of apps in your library. Only the newest version of each app is announced."
        actions={
          unread > 0 ? (
            <ActionForm action={markAllReadAction} className="space-y-1">
              <SubmitButton variant="secondary" size="sm">Mark all as read</SubmitButton>
            </ActionForm>
          ) : null
        }
      />
      {items.length === 0 ? (
        <EmptyState
          title="You're up to date"
          action={<Button asChild variant="secondary"><Link href="/library">Open your library</Link></Button>}
        >
          Save apps to your library and you will hear here when a new version is recorded.
        </EmptyState>
      ) : (
        <ol className="divide-y overflow-hidden rounded-card border bg-surface">
          {items.map((n) => (
            <li key={n.id} className={cn("flex items-center gap-4 px-4 py-3", !n.read_at && "bg-accent/5")}>
              {n.app ? <AppIcon name={n.app.name} src={n.app.icon_url} size="sm" /> : null}
              <div className="min-w-0 flex-1">
                {n.app ? (
                  <Link href={route(`/apps/${n.app.slug}`)} className="block truncate text-sm font-medium hover:underline">
                    {n.app.name} {n.version ? n.version.version : ""}
                  </Link>
                ) : (
                  <span className="text-sm text-muted">An app you saved is no longer listed</span>
                )}
                <div className="text-xs text-subtle">
                  New version · {relativeTime(n.created_at)}
                  {n.version?.build ? ` · build ${n.version.build}` : ""}
                </div>
              </div>
              {!n.read_at ? (
                <ActionForm action={markAllReadAction} hidden={{ id: n.id }} className="space-y-0">
                  <SubmitButton variant="ghost" size="sm" aria-label={`Mark ${n.app?.name ?? "notification"} as read`}>
                    <span className="size-2 rounded-full bg-accent" aria-hidden /> Read
                  </SubmitButton>
                </ActionForm>
              ) : null}
            </li>
          ))}
        </ol>
      )}
      {nextBefore ? (
        <Link href={{ pathname: "/notifications", query: { before: nextBefore } }} className="inline-flex h-10 items-center rounded-full border px-4 text-sm hover:bg-surface-raised">
          Older
        </Link>
      ) : null}
    </div>
  );
}
