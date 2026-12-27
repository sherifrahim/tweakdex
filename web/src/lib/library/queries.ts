import "server-only";
import { fromPostgresError } from "@/lib/api/respond";
import type { ServerSupabase } from "@/lib/supabase/server";
import type { NotificationSettingsRow } from "@/types/database";

/** Unread in-app notifications. Never throws: a header badge must not take a page down. */
export async function unreadNotificationCount(supabase: ServerSupabase, userId: string): Promise<number> {
  const { count, error } = await supabase
    .from("notifications")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .is("read_at", null);
  if (error) return 0;
  return count ?? 0;
}

export type NotificationItem = {
  id: string;
  kind: "new_version";
  read_at: string | null;
  created_at: string;
  app: { id: string; slug: string; name: string; icon_url: string | null } | null;
  version: { id: string; version: string; build: string; released_at: string | null } | null;
};

export async function listNotifications(
  supabase: ServerSupabase,
  userId: string,
  options: { before?: string; limit?: number; unreadOnly?: boolean } = {},
): Promise<{ items: NotificationItem[]; nextBefore: string | null }> {
  const limit = Math.min(Math.max(options.limit ?? 30, 1), 100);
  let query = supabase
    .from("notifications")
    .select(
      "id, kind, read_at, created_at, app:apps ( id, slug, name, icon_url ), version:app_versions ( id, version, build, released_at )",
    )
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(limit + 1);
  if (options.before) query = query.lt("created_at", options.before);
  if (options.unreadOnly) query = query.is("read_at", null);
  const { data, error } = await query;
  if (error) throw fromPostgresError(error);
  const rows = (data ?? []) as unknown as NotificationItem[];
  const hasMore = rows.length > limit;
  const items = hasMore ? rows.slice(0, limit) : rows;
  return { items, nextBefore: hasMore ? (items.at(-1)?.created_at ?? null) : null };
}

export async function markNotificationsRead(supabase: ServerSupabase, ids: string[] | null): Promise<number> {
  const { data, error } = await supabase.rpc("mark_notifications_read", { p_ids: ids });
  if (error) throw fromPostgresError(error);
  return (data as number) ?? 0;
}

export async function getNotificationSettings(supabase: ServerSupabase, userId: string): Promise<NotificationSettingsRow> {
  const { data, error } = await supabase
    .from("notification_settings")
    .select("user_id, in_app, email_digest, updated_at")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw fromPostgresError(error);
  return (data as NotificationSettingsRow | null) ?? { user_id: userId, in_app: true, email_digest: "off", updated_at: new Date(0).toISOString() };
}

export async function saveNotificationSettings(
  supabase: ServerSupabase,
  userId: string,
  settings: Pick<NotificationSettingsRow, "in_app" | "email_digest">,
): Promise<void> {
  const { error } = await supabase
    .from("notification_settings")
    .upsert({ user_id: userId, ...settings }, { onConflict: "user_id" });
  if (error) throw fromPostgresError(error);
}

export type LibraryEntry = {
  saved_at: string;
  app: {
    id: string;
    slug: string;
    name: string;
    subtitle: string | null;
    developer_name: string | null;
    icon_url: string | null;
    rights_status: "open_source" | "authorized_modified" | "unverified";
    is_featured: boolean;
    updated_at: string;
  };
  latest: { version: string; build: string; released_at: string | null; created_at: string } | null;
  updatedSinceSaved: boolean;
  unread: number;
};

/** The library with each app's newest version and whether it changed since the app was saved. */
export async function listLibrary(supabase: ServerSupabase, userId: string): Promise<LibraryEntry[]> {
  const [favorites, unread] = await Promise.all([
    supabase
      .from("favorites")
      .select(
        "created_at, apps ( id, slug, name, subtitle, developer_name, icon_url, rights_status, is_featured, updated_at, app_versions ( version, build, released_at, created_at ) )",
      )
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(200),
    supabase.from("notifications").select("app_id").eq("user_id", userId).is("read_at", null).limit(1000),
  ]);
  if (favorites.error) throw fromPostgresError(favorites.error);
  const unreadByApp = new Map<string, number>();
  for (const row of (unread.data ?? []) as { app_id: string }[]) unreadByApp.set(row.app_id, (unreadByApp.get(row.app_id) ?? 0) + 1);

  type Raw = {
    created_at: string;
    apps: (LibraryEntry["app"] & { app_versions: NonNullable<LibraryEntry["latest"]>[] }) | null;
  };
  return ((favorites.data ?? []) as unknown as Raw[]).flatMap((row) => {
    if (!row.apps) return [];
    const { app_versions, ...app } = row.apps;
    const latest = newestVersion(app_versions);
    return [{
      saved_at: row.created_at,
      app,
      latest,
      updatedSinceSaved: latest ? latest.created_at > row.created_at : false,
      unread: unreadByApp.get(app.id) ?? 0,
    }];
  });
}

/** Newest by release date, falling back to when it was recorded. */
export function newestVersion<T extends { released_at: string | null; created_at: string }>(versions: readonly T[]): T | null {
  let best: T | null = null;
  for (const v of versions) {
    const key = v.released_at ?? v.created_at;
    if (!best || key > (best.released_at ?? best.created_at)) best = v;
  }
  return best;
}
