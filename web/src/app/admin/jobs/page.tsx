import Link from "next/link";
import { cancelJobAction, retryJobAction } from "@/app/admin/actions";
import { ActionForm, SubmitButton } from "@/components/admin/action-form";
import { List, Mono, PageHeader, StatusPill, relativeTime, route } from "@/components/admin/ui";
import { listJobs } from "@/lib/admin/queries";
import { requireStaffPage } from "@/lib/auth";
import { firstValues } from "@/lib/validation/catalogue";
import type { JobStatus } from "@/types/database";

export const metadata = { title: "Jobs" };

const statuses: JobStatus[] = ["queued", "running", "failed", "succeeded", "cancelled"];
type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default async function JobsPage({ searchParams }: Props) {
  const { supabase } = await requireStaffPage("moderator", "/admin/jobs");
  const raw = firstValues(await searchParams).status;
  const status = statuses.find((s) => s === raw);
  const jobs = await listJobs(supabase, status);
  return (
    <div className="space-y-5">
      <PageHeader title="Jobs" description="The worker's queue. Failed jobs were retried with backoff until they ran out of attempts." />
      <div className="flex flex-wrap gap-2">
        <Link href="/admin/jobs" className={"rounded-full border px-3 py-1 text-sm " + (!status ? "bg-surface-raised" : "text-muted")}>All</Link>
        {statuses.map((s) => (
          <Link key={s} href={{ pathname: "/admin/jobs", query: { status: s } }} className={"rounded-full border px-3 py-1 text-sm " + (status === s ? "bg-surface-raised" : "text-muted")}>{s}</Link>
        ))}
      </div>
      <List empty="No jobs.">
        {jobs.map((j) => (
          <div key={j.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
            <div className="min-w-0 flex-1">
              <div className="text-sm font-medium">
                {j.type.replaceAll("_", " ")}{" "}
                {j.repository_id ? (
                  <Link href={route(`/admin/repositories/${j.repository_id}`)} className="text-xs text-accent hover:underline">repository</Link>
                ) : null}
              </div>
              <div className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-subtle">
                <span>created {relativeTime(j.created_at)}</span>
                <span>runs {relativeTime(j.run_after)}</span>
                <span>attempt {j.attempts}/{j.max_attempts}</span>
                {j.locked_by ? <Mono>{j.locked_by}</Mono> : null}
              </div>
              {j.last_error ? <p className="mt-1 font-mono text-xs break-words text-danger">{j.last_error}</p> : null}
            </div>
            <StatusPill status={j.status} />
            {j.status === "queued" ? (
              <ActionForm action={cancelJobAction} hidden={{ id: j.id }} className="space-y-0"><SubmitButton size="sm" variant="ghost">Cancel</SubmitButton></ActionForm>
            ) : null}
            {j.status === "failed" || j.status === "cancelled" ? (
              <ActionForm action={retryJobAction} hidden={{ id: j.id }} className="space-y-0"><SubmitButton size="sm" variant="secondary">Retry</SubmitButton></ActionForm>
            ) : null}
          </div>
        ))}
      </List>
    </div>
  );
}
