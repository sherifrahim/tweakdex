import { List, PageHeader, Pill, Row, StatusPill, relativeTime } from "@/components/admin/ui";
import { listSubmissions, personLabel } from "@/lib/admin/queries";
import { requireStaffPage } from "@/lib/auth";
import { firstValues } from "@/lib/validation/catalogue";
import type { SubmissionStatus } from "@/types/database";
import Link from "next/link";

export const metadata = { title: "Submissions" };

const views: Record<string, { label: string; statuses: SubmissionStatus[] }> = {
  queue: { label: "Queue", statuses: ["submitted", "in_review"] },
  decided: { label: "Decided", statuses: ["approved", "rejected"] },
  withdrawn: { label: "Withdrawn", statuses: ["withdrawn"] },
};

const kindLabel = { new_app: "New app", new_version: "New version", repository: "Repository" } as const;

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default async function SubmissionsPage({ searchParams }: Props) {
  const { supabase } = await requireStaffPage("moderator", "/admin/submissions");
  const { view: rawView } = firstValues(await searchParams);
  const view = rawView && rawView in views ? rawView : "queue";
  const items = await listSubmissions(supabase, views[view]!.statuses);
  return (
    <div className="space-y-5">
      <PageHeader title="Submissions" description="Oldest first. Approving a new app lists it with unverified rights. Verify rights separately on the app." />
      <div className="flex gap-2">
        {Object.entries(views).map(([key, v]) => (
          <Link
            key={key}
            href={{ pathname: "/admin/submissions", query: key === "queue" ? {} : { view: key } }}
            className={"rounded-full border px-3 py-1 text-sm " + (key === view ? "bg-surface-raised text-foreground" : "text-muted")}
          >
            {v.label}
          </Link>
        ))}
      </div>
      <List empty="No submissions here.">
        {items.map((s) => {
          const payload = s.payload as Record<string, unknown>;
          const title = (payload.name as string | undefined) ?? (payload.source_url as string | undefined) ?? (payload.version as string | undefined) ?? s.id;
          return (
            <Row
              key={s.id}
              href={`/admin/submissions/${s.id}`}
              title={title}
              meta={
                <>
                  <span>{kindLabel[s.kind]}</span>
                  <span>by {personLabel(s.submitter)}</span>
                  <span>{relativeTime(s.created_at)}</span>
                  {s.claimed_rights_status !== "unverified" ? <span>claims {s.claimed_rights_status.replaceAll("_", " ")}</span> : null}
                </>
              }
              trailing={<StatusPill status={s.status} />}
            />
          );
        })}
      </List>
      {view === "queue" && items.length >= 100 ? <Pill tone="warn">Showing the oldest 100</Pill> : null}
    </div>
  );
}
