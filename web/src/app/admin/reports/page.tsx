import Link from "next/link";
import { resolveReportAction } from "@/app/admin/actions";
import { ActionForm, SubmitButton } from "@/components/admin/action-form";
import { TextArea } from "@/components/admin/fields";
import { PageHeader, Panel, StatusPill, relativeTime, route } from "@/components/admin/ui";
import { listReports, personLabel } from "@/lib/admin/queries";
import { requireStaffPage } from "@/lib/auth";
import { firstValues } from "@/lib/validation/catalogue";

export const metadata = { title: "Reports" };

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default async function ReportsPage({ searchParams }: Props) {
  const { supabase } = await requireStaffPage("moderator", "/admin/reports");
  const closed = firstValues(await searchParams).view === "closed";
  const reports = await listReports(supabase, !closed);
  return (
    <div className="space-y-5">
      <PageHeader
        title="Reports"
        description="Copyright reports about a listing are acted on from the app page: remove the listing or set its rights to unverified, then resolve the report here."
      />
      <div className="flex gap-2">
        <Link href="/admin/reports" className={"rounded-full border px-3 py-1 text-sm " + (!closed ? "bg-surface-raised" : "text-muted")}>Open</Link>
        <Link href={{ pathname: "/admin/reports", query: { view: "closed" } }} className={"rounded-full border px-3 py-1 text-sm " + (closed ? "bg-surface-raised" : "text-muted")}>Closed</Link>
      </div>
      {reports.length === 0 ? (
        <div className="rounded-card border border-dashed px-4 py-10 text-center text-sm text-muted">No reports here.</div>
      ) : (
        <div className="space-y-3">
          {reports.map((report) => (
            <Panel
              key={report.id}
              title={`${report.reason.replaceAll("_", " ")} · ${report.app?.name ?? "package"}`}
              actions={<StatusPill status={report.status} />}
            >
              <div className="space-y-3 text-sm">
                <p className="whitespace-pre-line">{report.details}</p>
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-subtle">
                  <span>from {personLabel(report.reporter)}</span>
                  <span>{relativeTime(report.created_at)}</span>
                  {report.app ? (
                    <Link href={route(`/admin/apps/${report.app.id}`)} className="text-accent hover:underline">
                      Open app ({report.app.moderation_status}, {report.app.rights_status.replaceAll("_", " ")})
                    </Link>
                  ) : null}
                </div>
                {report.resolution_notes ? <p className="rounded-xl bg-surface-raised p-3 text-muted">{report.resolution_notes}</p> : null}
                {!closed ? (
                  <ActionForm action={resolveReportAction} hidden={{ id: report.id }}>
                    <TextArea name="notes" rows={2} placeholder="Resolution notes (required to resolve or dismiss)" maxLength={4000} />
                    <div className="flex flex-wrap gap-2">
                      {report.status === "open" ? <SubmitButton name="status" value="triaged" variant="secondary" size="sm">Triage</SubmitButton> : null}
                      <SubmitButton name="status" value="resolved" size="sm">Resolve</SubmitButton>
                      <SubmitButton name="status" value="dismissed" variant="ghost" size="sm">Dismiss</SubmitButton>
                    </div>
                  </ActionForm>
                ) : null}
              </div>
            </Panel>
          ))}
        </div>
      )}
    </div>
  );
}
