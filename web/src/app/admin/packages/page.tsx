import { publishArtifactAction, rejectArtifactAction, takeDownArtifactAction } from "@/app/admin/actions";
import { ActionForm, SubmitButton } from "@/components/admin/action-form";
import { Select, TextInput } from "@/components/admin/fields";
import { Mono, PageHeader, Panel, Pill, StatusPill, relativeTime } from "@/components/admin/ui";
import { listArtifactsNeedingAttention, versionsForBundles } from "@/lib/admin/queries";
import { requireStaffPage } from "@/lib/auth";
import { formatBytes } from "@/lib/utils";

export const metadata = { title: "Packages" };

type Policy = { blocked?: string[]; review?: string[] };

export default async function PackagesPage() {
  const { supabase } = await requireStaffPage("moderator", "/admin/packages");
  const artifacts = await listArtifactsNeedingAttention(supabase);
  const versions = await versionsForBundles(
    supabase,
    [...new Set(artifacts.filter((a) => a.status === "ready" && a.bundle_id).map((a) => a.bundle_id as string))],
  );
  return (
    <div className="space-y-5">
      <PageHeader
        title="Packages"
        description="Uploaded packages through inspection and scanning, ready ones waiting for a decision, and published ones. Only packages with a clean scan, verified rights and a matching bundle ID can be published; the database checks this again."
      />
      {artifacts.length === 0 ? (
        <div className="rounded-card border border-dashed px-4 py-10 text-center text-sm text-muted">
          No packages need attention. Packages appear here once uploads are enabled.
        </div>
      ) : (
        <div className="space-y-3">
          {artifacts.map((a) => {
            const inspection = (a.inspection ?? {}) as { policy?: Policy; error?: { code: string; message: string } };
            const policy = inspection.policy ?? {};
            return (
              <Panel key={a.id} title={a.bundle_id ? `${a.bundle_id} ${a.version ?? ""}` : "Not inspected yet"} actions={<StatusPill status={a.status} />}>
                <div className="space-y-3 text-sm">
                  <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-subtle">
                    <Mono>sha256 {a.sha256}</Mono>
                    <span>{formatBytes(a.size_bytes)}</span>
                    <span>{a.origin}</span>
                    <span>{relativeTime(a.created_at)}</span>
                    {a.is_encrypted ? <Pill tone="bad">FairPlay encrypted</Pill> : null}
                  </div>
                  {inspection.error ? <p className="text-danger">Inspection failed: {inspection.error.message}</p> : null}
                  {policy.blocked?.length ? (
                    <ul className="list-disc space-y-1 pl-5 text-danger">{policy.blocked.map((b) => <li key={b}>{b}</li>)}</ul>
                  ) : null}
                  {policy.review?.length ? (
                    <ul className="list-disc space-y-1 pl-5 text-unverified">{policy.review.map((r) => <li key={r}>{r}</li>)}</ul>
                  ) : null}
                  {a.status === "ready" ? (
                    (versions[a.bundle_id ?? ""] ?? []).length > 0 ? (
                      <ActionForm action={publishArtifactAction} hidden={{ id: a.id }} className="flex flex-wrap items-start gap-2 space-y-0">
                        <Select name="app_version_id" className="h-9 max-w-xs" required defaultValue="">
                          <option value="" disabled>Version</option>
                          {(versions[a.bundle_id ?? ""] ?? []).map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
                        </Select>
                        <Select name="rights_status" className="h-9 max-w-xs" required defaultValue="open_source">
                          <option value="open_source">Open source</option>
                          <option value="authorized_modified">Authorised modification</option>
                        </Select>
                        <TextInput name="notes" placeholder="Notes (optional)" className="h-9 max-w-xs" />
                        <SubmitButton size="sm">Publish</SubmitButton>
                      </ActionForm>
                    ) : (
                      <p className="text-xs text-subtle">No approved app with this bundle ID has a version yet, so it cannot be published.</p>
                    )
                  ) : null}
                  {a.status === "published" ? (
                    <ActionForm action={takeDownArtifactAction} hidden={{ id: a.id }} className="flex flex-wrap items-start gap-2 space-y-0">
                      <TextInput name="reason" placeholder="Reason for the takedown" className="h-9 max-w-sm" required minLength={5} />
                      <SubmitButton size="sm" variant="danger">Take down</SubmitButton>
                    </ActionForm>
                  ) : null}
                  {a.status !== "rejected" && a.status !== "published" ? (
                    <ActionForm action={rejectArtifactAction} hidden={{ id: a.id }} className="flex flex-wrap items-start gap-2 space-y-0">
                      <TextInput name="reason" placeholder="Reason for rejection" className="h-9 max-w-sm" required minLength={3} />
                      <SubmitButton size="sm" variant="danger">Reject package</SubmitButton>
                    </ActionForm>
                  ) : null}
                </div>
              </Panel>
            );
          })}
        </div>
      )}
    </div>
  );
}
