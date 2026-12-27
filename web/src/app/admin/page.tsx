import Link from "next/link";
import { PageHeader, route } from "@/components/admin/ui";
import { queueCounts } from "@/lib/admin/queries";
import { requireStaffPage } from "@/lib/auth";

export const metadata = { title: "Overview" };

const cards: { key: keyof Awaited<ReturnType<typeof queueCounts>>; label: string; href: string; hint: string }[] = [
  { key: "submissions", label: "Submissions to review", href: "/admin/submissions", hint: "New apps, versions and repositories" },
  { key: "reports", label: "Open reports", href: "/admin/reports", hint: "Copyright, malware and broken listings" },
  { key: "repositories_pending", label: "Repositories awaiting approval", href: "/admin/repositories?status=pending", hint: "Not synced until approved" },
  { key: "repositories_failing", label: "Failing repositories", href: "/admin/repositories?status=failing", hint: "Five or more failed syncs in a row" },
  { key: "artifacts_flagged", label: "Flagged packages", href: "/admin/packages", hint: "Malware verdicts or policy blocks" },
  { key: "apps_unverified", label: "Listed apps with unverified rights", href: "/admin/apps?rights=unverified&moderation=approved", hint: "Metadata only, no downloads" },
  { key: "apps_pending", label: "Apps pending listing", href: "/admin/apps?moderation=pending", hint: "Hidden from the catalogue" },
  { key: "jobs_failed", label: "Failed jobs this week", href: "/admin/jobs?status=failed", hint: "Out of retries" },
];

export default async function AdminOverview() {
  const { supabase } = await requireStaffPage("moderator");
  const counts = await queueCounts(supabase);
  return (
    <div className="space-y-6">
      <PageHeader title="Overview" description="What needs a decision. Every action you take here is written to the audit log with your name." />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {cards.map((card) => {
          const value = counts[card.key] ?? 0;
          return (
            <Link key={card.key} href={route(card.href)} className="group rounded-card border bg-surface p-5 hover:bg-surface-raised/60">
              <div className={"font-display text-3xl font-semibold tabular-nums " + (value > 0 ? "text-foreground" : "text-subtle")}>{value}</div>
              <div className="mt-1 text-sm font-medium">{card.label}</div>
              <div className="mt-0.5 text-xs text-subtle">{card.hint}</div>
            </Link>
          );
        })}
      </div>
    </div>
  );
}
