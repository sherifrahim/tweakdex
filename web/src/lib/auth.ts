import "server-only";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import { allowedEmailsFromEnv, isEmailAllowed } from "@/lib/access";
import { createSupabaseServerClient, getRequestUser, type ServerSupabase } from "@/lib/supabase/server";
import type { UserRole } from "@/types/database";

/**
 * The signed-in user for this request, validated with Supabase Auth. Cached per request.
 * Accounts outside ALLOWED_EMAILS count as signed out (server-side half of the private-site wall).
 */
export const getCurrentUser = cache(async () => {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { supabase: null, user: null } as const;
  const found = await getRequestUser(supabase);
  const user = found && isEmailAllowed(found.email, allowedEmailsFromEnv()) ? found : null;
  return { supabase, user } as const;
});

const rank: Record<UserRole, number> = { user: 0, moderator: 1, admin: 2 };

export function roleAtLeast(role: UserRole | null | undefined, minimum: UserRole): boolean {
  return rank[role ?? "user"] >= rank[minimum];
}

/** The signed-in user's role, read from the database (never from the session or client). Cached per request. */
export const getViewerRole = cache(async (): Promise<UserRole | null> => {
  const { supabase, user } = await getCurrentUser();
  if (!supabase || !user) return null;
  const { data } = await supabase.from("profiles").select("role").eq("id", user.id).maybeSingle();
  return (data?.role as UserRole | undefined) ?? "user";
});

export type StaffContext = { supabase: ServerSupabase; userId: string; role: UserRole };

/**
 * Gate for staff pages. Signed-out visitors go to sign-in. Signed-in people without the role get a 404,
 * so the staff area does not announce itself. Postgres RLS checks the role again on every query.
 */
export async function requireStaffPage(minimum: UserRole = "moderator", path = "/admin"): Promise<StaffContext> {
  const { supabase, user } = await getCurrentUser();
  if (!supabase) notFound();
  if (!user) redirect(`/sign-in?next=${encodeURIComponent(path)}` as never);
  const role = await getViewerRole();
  if (!roleAtLeast(role, minimum)) notFound();
  return { supabase, userId: user.id, role: role ?? "user" };
}
