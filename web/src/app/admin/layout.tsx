import type { Metadata } from "next";
import type { ReactNode } from "react";
import { AdminNav } from "@/components/admin/admin-nav";
import { queueCounts } from "@/lib/admin/queries";
import { requireStaffPage } from "@/lib/auth";

export const metadata: Metadata = { title: { default: "Staff", template: "%s · Staff" }, robots: { index: false, follow: false } };

export default async function AdminLayout({ children }: { children: ReactNode }) {
  const { supabase, role } = await requireStaffPage("moderator");
  const counts = await queueCounts(supabase);
  return (
    <div className="space-y-6">
      <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-subtle">
        <span className="size-1.5 rounded-full bg-accent" aria-hidden /> Staff area · {role}
      </div>
      <AdminNav role={role} counts={counts} />
      {children}
    </div>
  );
}
