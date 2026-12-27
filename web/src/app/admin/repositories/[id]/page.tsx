import Link from "next/link";
import { notFound } from "next/navigation";
import { linkRepositoryAppAction, reviewRepositoryAction, setVersionSourceAction, syncRepositoryAction } from "@/app/admin/actions";
import { ActionForm, SubmitButton } from "@/components/admin/action-form";
import { Field, TextArea } from "@/components/admin/fields";
import { Facts, List, Mono, PageHeader, Panel, Pill, Row, StatusPill, relativeTime, route } from "@/components/admin/ui";
import { getRepository, personLabel } from "@/lib/admin/queries";
import { requireStaffPage } from "@/lib/auth";
import { formatDate } from "@/lib/utils";
import { uuidSchema } from "@/lib/validation/catalogue";

export const metadata = { title: "Repository" };

type Props = { params: Promise<{ id: string }> };

export default async function RepositoryPage({ params }: Props) {
  const parsed = uuidSchema.safeParse((await params).id);
  if (!parsed.success) notFound();
  const { supabase } = await requireStaffPage("moderator", `/admin/repositories/${parsed.data}`);
  const result = await getRepository(supabase, parsed.data);
  if (!result) notFound();
  const { repository: repo, listings, jobs } = result;
  const stats = (repo.last_sync_stats ?? {}) as Record<string, number | string>;
  const syncable = repo.status === "active" || repo.status === "failing";

  return (
    <div className="space-y-6">
      <PageHeader title={repo.name} description={<Mono>{repo.source_url}</Mono>} actions={<StatusPill status={repo.status} />} />

      <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
        <div className="space-y-6">
          {repo.last_error ? (
            <Panel title="Last error">
              <p className="font-mono text-xs break-words text-danger">{repo.last_error}</p>
            </Panel>
          ) : null}

          <Panel title={`Listed apps (${listings.length})`}>
            <p className="mb-3 text-xs text-subtle">
              Listings match an app automatically when exactly one app has the same bundle ID. Version import is off until you
              turn it on for a listing you trust as that app&apos;s official source.
            </p>
            <List empty={repo.last_synced_at ? "The source lists no valid apps." : "Not synced yet."}>
              {listings.map((l) => {
                const listedAt = typeof stats.listed_at === "string" ? stats.listed_at : null;
                const stale = listedAt !== null && new Date(l.last_seen_at) < new Date(listedAt);
                return (
                  <div key={l.id} className="space-y-2 px-4 py-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="truncate text-sm font-medium">{l.external_name}</div>
                        <div className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-subtle">
                          <Mono>{l.external_bundle_id}</Mono>
                          <span>version {l.external_version ?? "unknown"}</span>
                          {stale ? <Pill tone="warn">no longer listed</Pill> : null}
                        </div>
                      </div>
                      {l.app ? (
                        <Link href={route(`/admin/apps/${l.app.id}`)} className="shrink-0 text-xs text-accent hover:underline">
                          {l.app.name}
                        </Link>
                      ) : (
                        <Pill>unmatched</Pill>
                      )}
                    </div>
                    {l.app ? (
                      <div className="flex flex-wrap gap-2">
                        <ActionForm action={setVersionSourceAction} hidden={{ id: l.id, enabled: l.version_source ? "false" : "true" }} className="space-y-1">
                          <SubmitButton size="sm" variant={l.version_source ? "secondary" : "ghost"}>
                            {l.version_source ? "Stop importing versions" : "Import versions from here"}
                          </SubmitButton>
                        </ActionForm>
                        <ActionForm action={linkRepositoryAppAction} hidden={{ id: l.id }} className="space-y-1">
                          <SubmitButton size="sm" variant="ghost">Unlink</SubmitButton>
                        </ActionForm>
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </List>
          </Panel>

          <Panel title="Recent jobs">
            <List empty="No jobs yet.">
              {jobs.map((j) => (
                <Row
                  key={j.id}
                  title={j.type.replaceAll("_", " ")}
                  meta={<><span>{relativeTime(j.created_at)}</span><span>attempt {j.attempts}/{j.max_attempts}</span>{j.last_error ? <span className="text-danger">{j.last_error.slice(0, 120)}</span> : null}</>}
                  trailing={<StatusPill status={j.status} />}
                />
              ))}
            </List>
          </Panel>
        </div>

        <aside className="space-y-6">
          <Facts
            items={[
              ["Format", repo.format],
              ["Submitted by", repo.owner ? personLabel(repo.owner) : "staff"],
              ["Added", formatDate(repo.created_at)],
              ["Last sync", repo.last_synced_at ? `${relativeTime(repo.last_synced_at)} (${repo.last_sync_status ?? "unknown"})` : "never"],
              ["Interval", `${repo.sync_interval_minutes} min`],
              ["Failures in a row", String(repo.consecutive_failures)],
              ...(Object.keys(stats).length
                ? ([["Last result", Object.entries(stats).filter(([k]) => k !== "listed_at").map(([k, v]) => `${k.replaceAll("_", " ")}: ${v}`).join(", ")]] as [string, string][])
                : []),
            ]}
          />
          {syncable ? (
            <ActionForm action={syncRepositoryAction} hidden={{ id: repo.id }}>
              <SubmitButton variant="secondary" className="w-full">Sync now</SubmitButton>
            </ActionForm>
          ) : null}
          <Panel title="Decision">
            <ActionForm action={reviewRepositoryAction} hidden={{ id: repo.id }}>
              <Field label="Reason" hint="Required to pause or reject.">
                <TextArea name="reason" rows={3} maxLength={4000} />
              </Field>
              <div className="flex flex-wrap gap-2">
                {repo.status !== "active" ? <SubmitButton name="status" value="active">Approve and sync</SubmitButton> : null}
                {repo.status === "active" || repo.status === "failing" ? (
                  <SubmitButton name="status" value="paused" variant="secondary">Pause</SubmitButton>
                ) : null}
                {repo.status !== "rejected" ? <SubmitButton name="status" value="rejected" variant="danger">Reject</SubmitButton> : null}
              </div>
            </ActionForm>
          </Panel>
        </aside>
      </div>
    </div>
  );
}
