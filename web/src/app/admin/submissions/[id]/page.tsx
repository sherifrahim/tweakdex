import Link from "next/link";
import { notFound } from "next/navigation";
import { decideSubmissionAction } from "@/app/admin/actions";
import { ActionForm, SubmitButton } from "@/components/admin/action-form";
import { Field, TextArea } from "@/components/admin/fields";
import { Facts, Mono, PageHeader, Panel, Pill, StatusPill, relativeTime, route } from "@/components/admin/ui";
import { appsWithBundleId, getSubmission, personLabel } from "@/lib/admin/queries";
import { requireStaffPage } from "@/lib/auth";
import { formatDate } from "@/lib/utils";
import { uuidSchema } from "@/lib/validation/catalogue";

export const metadata = { title: "Submission" };

type Props = { params: Promise<{ id: string }> };

const payloadLabels: Record<string, string> = {
  name: "Name", bundle_id: "Bundle ID", subtitle: "Subtitle", developer_name: "Developer", description: "Description",
  homepage_url: "Website", source_code_url: "Source code", license_spdx: "Licence", categories: "Categories",
  source_url: "Source URL", notes: "Notes", version: "Version", build: "Build", min_os_version: "Minimum iOS",
  release_notes: "Release notes",
};

function renderValue(value: unknown): React.ReactNode {
  if (Array.isArray(value)) return value.map(String).join(", ");
  if (typeof value === "string" && /^https:\/\//.test(value)) {
    return (
      <a href={value} target="_blank" rel="noopener noreferrer nofollow" className="break-all text-accent hover:underline">
        {value}
      </a>
    );
  }
  if (value === null || value === undefined || value === "") return <span className="text-subtle">none</span>;
  return typeof value === "object" ? <Mono>{JSON.stringify(value)}</Mono> : String(value);
}

export default async function SubmissionPage({ params }: Props) {
  const parsed = uuidSchema.safeParse((await params).id);
  if (!parsed.success) notFound();
  const { supabase, userId, role } = await requireStaffPage("moderator", `/admin/submissions/${parsed.data}`);
  const submission = await getSubmission(supabase, parsed.data);
  if (!submission) notFound();

  const payload = submission.payload as Record<string, unknown>;
  const bundleId = typeof payload.bundle_id === "string" ? payload.bundle_id : submission.app?.bundle_id;
  const duplicates = bundleId ? await appsWithBundleId(supabase, bundleId) : [];
  const open = submission.status === "submitted" || submission.status === "in_review";
  const ownSubmission = submission.submitter_id === userId && role !== "admin";

  return (
    <div className="space-y-6">
      <PageHeader
        title={(payload.name as string) ?? (payload.source_url as string) ?? "Submission"}
        description={<>Submitted {relativeTime(submission.created_at)} by {personLabel(submission.submitter)}</>}
        actions={<StatusPill status={submission.status} />}
      />

      <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
        <div className="space-y-6">
          <Panel title="What was submitted">
            <Facts
              items={Object.entries(payload)
                .filter(([, v]) => v !== null && v !== undefined && v !== "")
                .map(([k, v]) => [payloadLabels[k] ?? k, renderValue(v)])}
            />
          </Panel>

          <Panel title="Claimed redistribution rights">
            <div className="space-y-2 text-sm">
              <div className="flex items-center gap-2">
                <StatusPill status={submission.claimed_rights_status} />
                <span className="text-subtle">claimed by the submitter, not verified</span>
              </div>
              {submission.rights_evidence ? (
                <p className="whitespace-pre-line text-muted">{submission.rights_evidence}</p>
              ) : (
                <p className="text-subtle">No evidence given.</p>
              )}
              <p className="text-xs text-subtle">
                Approval never grants rights. After approval, check the evidence and record it on the app&apos;s rights panel.
              </p>
            </div>
          </Panel>

          {duplicates.length > 0 ? (
            <Panel title="Apps with the same bundle ID">
              <ul className="space-y-2 text-sm">
                {duplicates.map((app) => (
                  <li key={app.id} className="flex items-center justify-between gap-3">
                    <Link href={route(`/admin/apps/${app.id}`)} className="text-accent hover:underline">
                      {app.name}
                    </Link>
                    <span className="flex gap-1">
                      <StatusPill status={app.moderation_status} />
                      <StatusPill status={app.rights_status} />
                    </span>
                  </li>
                ))}
              </ul>
              <p className="mt-3 text-xs text-subtle">A different publisher using an existing bundle ID can indicate impersonation.</p>
            </Panel>
          ) : null}
        </div>

        <aside className="space-y-6">
          <Facts
            items={[
              ["Kind", submission.kind.replaceAll("_", " ")],
              ["Reviewer", submission.reviewer ? personLabel(submission.reviewer) : "none"],
              ["Reviewed", submission.reviewed_at ? formatDate(submission.reviewed_at) : "not yet"],
              ...(submission.app
                ? ([["App", <Link key="a" className="text-accent hover:underline" href={route(`/admin/apps/${submission.app.id}`)}>{submission.app.name}</Link>]] as [string, React.ReactNode][])
                : []),
              ...(submission.repository
                ? ([["Repository", <Link key="r" className="text-accent hover:underline" href={route(`/admin/repositories/${submission.repository.id}`)}>{submission.repository.name}</Link>]] as [string, React.ReactNode][])
                : []),
            ]}
          />
          {submission.review_notes ? (
            <Panel title="Review notes">
              <p className="whitespace-pre-line text-sm text-muted">{submission.review_notes}</p>
            </Panel>
          ) : null}

          {open ? (
            <Panel title="Decision">
              {ownSubmission ? (
                <Pill tone="warn">You submitted this. Another moderator or an admin must review it.</Pill>
              ) : (
                <ActionForm action={decideSubmissionAction} hidden={{ id: submission.id }}>
                  <Field label="Notes" hint="Required to reject. The submitter sees these.">
                    <TextArea name="notes" rows={4} maxLength={4000} />
                  </Field>
                  <div className="flex flex-wrap gap-2">
                    <SubmitButton name="decision" value="approve">Approve</SubmitButton>
                    <SubmitButton name="decision" value="reject" variant="danger">Reject</SubmitButton>
                    {submission.status === "submitted" ? (
                      <SubmitButton name="decision" value="start_review" variant="secondary">Take for review</SubmitButton>
                    ) : null}
                  </div>
                </ActionForm>
              )}
            </Panel>
          ) : null}
        </aside>
      </div>
    </div>
  );
}
