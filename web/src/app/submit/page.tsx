import { PackageUpload } from "@/components/community/package-upload";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { submitAppAction, submitRepositoryAction, withdrawSubmissionAction } from "@/app/submit/actions";
import { ActionForm, SubmitButton } from "@/components/admin/action-form";
import { Checkbox, Field, Select, TextArea, TextInput } from "@/components/admin/fields";
import { List, PageHeader, Panel, StatusPill, relativeTime } from "@/components/admin/ui";
import { NotConfigured } from "@/components/catalogue/empty-state";
import { getCurrentUser } from "@/lib/auth";
import { listCategories } from "@/lib/catalogue/queries";
import { listOwnSubmissions } from "@/lib/community/commands";

export const metadata: Metadata = { title: "Submit" };

export default async function SubmitPage() {
  const { supabase, user } = await getCurrentUser();
  if (!supabase) return <NotConfigured />;
  if (!user) redirect("/sign-in?next=/submit");
  const [categories, mine] = await Promise.all([listCategories(supabase), listOwnSubmissions(supabase, user.id)]);

  return (
    <div className="space-y-8">
      <PageHeader
        title="Submit to the catalogue"
        description="Suggest an app or an AltStore-format source. Everything is reviewed by a person. Rights you claim are checked before any package is ever offered for download."
      />

      <div className="grid gap-6 lg:grid-cols-2">
        <Panel title="An app">
          <ActionForm action={submitAppAction}>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Name"><TextInput name="name" required maxLength={120} /></Field>
              <Field label="Bundle ID"><TextInput name="bundle_id" required placeholder="org.example.app" autoCapitalize="none" autoCorrect="off" /></Field>
            </div>
            <Field label="Subtitle"><TextInput name="subtitle" maxLength={160} /></Field>
            <Field label="Developer"><TextInput name="developer_name" maxLength={120} /></Field>
            <Field label="Description"><TextArea name="description" rows={4} maxLength={20000} /></Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Website"><TextInput name="homepage_url" type="url" placeholder="https://" /></Field>
              <Field label="Source code"><TextInput name="source_code_url" type="url" placeholder="https://" /></Field>
            </div>
            <Field label="Licence (SPDX)" hint="For example MIT, GPL-3.0-only, Apache-2.0"><TextInput name="license_spdx" /></Field>
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">Categories (up to 3)</legend>
              <div className="grid grid-cols-2 gap-1">
                {categories.map((c) => <Checkbox key={c.id} name="categories" value={c.slug} label={c.name} />)}
              </div>
            </fieldset>
            <Field label="Redistribution rights">
              <Select name="claimed_rights_status" defaultValue="unverified">
                <option value="unverified">I don&apos;t know (list as metadata only)</option>
                <option value="open_source">Open source with a licence that allows redistribution</option>
                <option value="authorized_modified">Modified build authorized by the rights holder</option>
              </Select>
            </Field>
            <Field label="Evidence" hint="Required for a rights claim: the licence link, or where the rights holder gave permission.">
              <TextArea name="rights_evidence" rows={3} maxLength={4000} />
            </Field>
            <SubmitButton>Submit app</SubmitButton>
          </ActionForm>
        </Panel>

        <Panel title="A repository">
          <ActionForm action={submitRepositoryAction}>
            <Field label="Name"><TextInput name="name" required maxLength={120} /></Field>
            <Field label="Source URL" hint="The AltStore source JSON, served over https from a public host.">
              <TextInput name="source_url" type="url" required placeholder="https://example.org/apps.json" />
            </Field>
            <Field label="Website"><TextInput name="homepage_url" type="url" placeholder="https://" /></Field>
            <Field label="Description"><TextArea name="description" rows={3} maxLength={4000} /></Field>
            <Field label="Notes for reviewers"><TextArea name="notes" rows={2} maxLength={2000} /></Field>
            <SubmitButton>Submit repository</SubmitButton>
            <p className="text-xs text-subtle">
              Approved sources are read for metadata and links only. Packages are never downloaded or mirrored from them.
            </p>
          </ActionForm>
        </Panel>
      </div>

      <section className="space-y-3">
        <h2 className="font-display text-xl font-semibold tracking-tight">Your submissions</h2>
        <List empty="You haven't submitted anything yet.">
          {mine.map((s) => {
            const payload = s.payload as Record<string, unknown>;
            return (
              <div key={s.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium">{(payload.name as string) ?? (payload.source_url as string) ?? s.kind}</div>
                  <div className="mt-0.5 text-xs text-subtle">
                    {s.kind.replaceAll("_", " ")} · {relativeTime(s.created_at)}
                  </div>
                  {s.review_notes ? <p className="mt-1 text-xs text-muted">Reviewer: {s.review_notes}</p> : null}
                </div>
                <StatusPill status={s.status} />
                {(s.kind === "new_app" || s.kind === "new_version") && (s.status === "submitted" || s.status === "draft") ? (
                  s.artifact_id ? (
                    <span className="text-xs text-subtle">Package attached</span>
                  ) : (
                    <div className="w-full">
                      <p className="mb-1 text-xs text-subtle">
                        Optional: attach the package, if you have the right to redistribute it. Only open-source or
                        rights-verified packages are ever offered for download.
                      </p>
                      <PackageUpload submissionId={s.id} />
                    </div>
                  )
                ) : null}
                {s.status === "submitted" || s.status === "draft" ? (
                  <ActionForm action={withdrawSubmissionAction} hidden={{ id: s.id }} className="space-y-0">
                    <SubmitButton size="sm" variant="ghost">Withdraw</SubmitButton>
                  </ActionForm>
                ) : null}
              </div>
            );
          })}
        </List>
      </section>
    </div>
  );
}
