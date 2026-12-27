import { rejectArtifactAction } from "@/app/admin/actions";
import { ActionForm, SubmitButton } from "@/components/admin/action-form";
import { TextInput } from "@/components/admin/fields";
import { Mono, PageHeader, Panel, Pill, StatusPill, relativeTime } from "@/components/admin/ui";
import { listArtifactsNeedingAttention } from "@/lib/admin/queries";
import { requireStaffPage } from "@/lib/auth";
import { formatBytes } from "@/lib/utils";

export const metadata = { title: "Packages" };

type Policy = { blocked?: string[]; review?: string[] };

export default async function PackagesPage() {
  const { supabase } = await requireStaffPage("moderator", "/admin/packages");
  const artifacts = await listArtifactsNeedingAttention(supabase);
  return (
    <div className="space-y-5">
      <PageHeader
        title="Packages"
        description="Packages in inspection, scanning or flagged. Publishing and hosting arrive with secure distribution (milestone 7), so nothing here can be published yet."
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
                  {a.status !== "rejected" ? (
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
