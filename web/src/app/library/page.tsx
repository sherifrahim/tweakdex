import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AppGrid } from "@/components/catalogue/app-card";
import { EmptyState, NotConfigured } from "@/components/catalogue/empty-state";
import { Button } from "@/components/ui/button";
import { getCurrentUser } from "@/lib/auth";
import { listFavorites } from "@/lib/catalogue/queries";

export const metadata: Metadata = { title: "Library" };

export default async function LibraryPage() {
  const { supabase, user } = await getCurrentUser();
  if (!supabase) return <NotConfigured />;
  if (!user) redirect("/sign-in?next=/library");
  const apps = await listFavorites(supabase, user.id);
  return (
    <div className="space-y-6">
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
      {apps.length > 0 ? (
        <AppGrid apps={apps} />
      ) : (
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
      )}
    </div>
  );
}
