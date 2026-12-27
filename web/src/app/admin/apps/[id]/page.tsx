import Link from "next/link";
import { notFound } from "next/navigation";
import { setListingAction, setRightsAction, updateAppAction } from "@/app/admin/actions";
import { ActionForm, SubmitButton } from "@/components/admin/action-form";
import { Checkbox, Field, Select, TextArea, TextInput } from "@/components/admin/fields";
import { Facts, List, Mono, PageHeader, Panel, Row, StatusPill, relativeTime, route } from "@/components/admin/ui";
import { getAdminApp, personLabel } from "@/lib/admin/queries";
import { requireStaffPage } from "@/lib/auth";
import { listCategories } from "@/lib/catalogue/queries";
import { rightsPresentation } from "@/lib/rights";
import { formatDate } from "@/lib/utils";
import { uuidSchema } from "@/lib/validation/catalogue";

export const metadata = { title: "App" };

type Props = { params: Promise<{ id: string }> };

export default async function AdminAppPage({ params }: Props) {
  const parsed = uuidSchema.safeParse((await params).id);
  if (!parsed.success) notFound();
  const { supabase } = await requireStaffPage("moderator", `/admin/apps/${parsed.data}`);
  const [app, categories] = await Promise.all([getAdminApp(supabase, parsed.data), listCategories(supabase)]);
  if (!app) notFound();

  return (
    <div className="space-y-6">
      <PageHeader
        title={app.name}
        description={<Mono>{app.bundle_id}</Mono>}
        actions={
          <>
            <StatusPill status={app.moderation_status} />
            <StatusPill status={app.rights_status} />
            {app.moderation_status === "approved" ? (
              <Link href={route(`/apps/${app.slug}`)} className="rounded-full border px-3 py-1 text-sm hover:bg-surface-raised">
                Public page
              </Link>
            ) : null}
          </>
        }
      />

      <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
        <div className="space-y-6">
          <Panel title="Details">
            <ActionForm action={updateAppAction} hidden={{ id: app.id }}>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Name"><TextInput name="name" defaultValue={app.name} required maxLength={120} /></Field>
                <Field label="Developer"><TextInput name="developer_name" defaultValue={app.developer_name ?? ""} maxLength={120} /></Field>
              </div>
              <Field label="Subtitle"><TextInput name="subtitle" defaultValue={app.subtitle ?? ""} maxLength={160} /></Field>
              <Field label="Description"><TextArea name="description" defaultValue={app.description ?? ""} rows={6} maxLength={20000} /></Field>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Website"><TextInput name="homepage_url" type="url" defaultValue={app.homepage_url ?? ""} /></Field>
                <Field label="Source code"><TextInput name="source_code_url" type="url" defaultValue={app.source_code_url ?? ""} /></Field>
              </div>
              <Field label="Icon URL" hint="https only. Icons are shown from this address.">
                <TextInput name="icon_url" type="url" defaultValue={app.icon_url ?? ""} />
              </Field>
              <fieldset className="space-y-2">
                <legend className="text-sm font-medium">Categories (up to 3)</legend>
                <div className="grid grid-cols-2 gap-1 sm:grid-cols-3">
                  {categories.map((c) => (
                    <Checkbox key={c.id} name="categories" value={c.slug} label={c.name} defaultChecked={app.categories.includes(c.slug)} />
                  ))}
                </div>
              </fieldset>
              <SubmitButton>Save details</SubmitButton>
            </ActionForm>
          </Panel>

          <Panel title="Versions">
            <List empty="No versions recorded.">
              {app.versions.map((v) => (
                <Row
                  key={v.id}
                  title={`${v.version}${v.build ? ` (${v.build})` : ""}`}
                  meta={
                    <>
                      <span>{v.released_at ? formatDate(v.released_at) : `recorded ${formatDate(v.created_at)}`}</span>
                      <span>{v.source_repository_id ? "from a repository" : "added by staff"}</span>
                    </>
                  }
                />
              ))}
            </List>
          </Panel>

          <Panel title="Packages">
            <List empty="No packages. Uploads and hosting arrive with secure distribution.">
              {app.artifacts.map((a) => (
                <Row
                  key={a.id}
                  title={<Mono>{a.sha256.slice(0, 16)}…</Mono>}
                  meta={<><span>{a.origin}</span><span>{relativeTime(a.created_at)}</span><span>{a.is_encrypted ? "encrypted" : a.is_encrypted === false ? "not encrypted" : "not inspected"}</span></>}
                  trailing={<><StatusPill status={a.status} /><StatusPill status={a.rights_status} /></>}
                />
              ))}
            </List>
          </Panel>

          <Panel title="Listed in repositories">
            <List empty="Not listed in any repository.">
              {app.listings.map((l) => (
                <Row
                  key={l.id}
                  href={l.repository ? `/admin/repositories/${l.repository.id}` : undefined}
                  title={l.repository?.name ?? "Repository"}
                  meta={<><span>version {l.external_version ?? "unknown"}</span><span>seen {relativeTime(l.last_seen_at)}</span></>}
                  trailing={l.version_source ? <StatusPill status="active" /> : null}
                />
              ))}
            </List>
          </Panel>
        </div>

        <aside className="space-y-6">
          <Panel title="Redistribution rights">
            <div className="mb-4 space-y-2 text-sm">
              <StatusPill status={app.rights_status} />
              <p className="text-muted">{rightsPresentation[app.rights_status].description}</p>
              <Facts
                items={[
                  ["Verified", app.rights_verified_at ? `${formatDate(app.rights_verified_at)} by ${personLabel(app.verifier)}` : "no"],
                  ["Licence", app.license_spdx ?? "not stated"],
                ]}
              />
              {app.rights_evidence ? <p className="whitespace-pre-line rounded-xl bg-surface-raised p-3 text-muted">{app.rights_evidence}</p> : null}
            </div>
            <ActionForm action={setRightsAction} hidden={{ id: app.id }}>
              <Field label="Rights status">
                <Select name="rights_status" defaultValue={app.rights_status}>
                  <option value="open_source">Open source</option>
                  <option value="authorized_modified">Authorized modification</option>
                  <option value="unverified">Unverified (metadata only)</option>
                </Select>
              </Field>
              <Field label="Evidence" hint="Links to the licence or the rights holder's written permission. Required.">
                <TextArea name="evidence" rows={4} required minLength={3} maxLength={4000} />
              </Field>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-1">
                <Field label="Licence (SPDX)"><TextInput name="license_spdx" defaultValue={app.license_spdx ?? ""} placeholder="MIT" /></Field>
                <Field label="Source code URL"><TextInput name="source_code_url" type="url" defaultValue={app.source_code_url ?? ""} /></Field>
              </div>
              <SubmitButton>Record rights decision</SubmitButton>
              <p className="text-xs text-subtle">Setting unverified queues removal of any stored binaries for this app.</p>
            </ActionForm>
          </Panel>

          <Panel title="Listing">
            <ActionForm action={setListingAction} hidden={{ id: app.id }}>
              <Field label="Status">
                <Select name="moderation_status" defaultValue={app.moderation_status}>
                  <option value="pending">Pending (hidden)</option>
                  <option value="approved">Approved (listed)</option>
                  <option value="rejected">Rejected</option>
                  <option value="removed">Removed (takedown)</option>
                </Select>
              </Field>
              <Checkbox name="is_featured" label="Feature on the home page" defaultChecked={app.is_featured} />
              <Field label="Reason" hint="Required to reject or remove.">
                <TextArea name="reason" rows={2} maxLength={4000} />
              </Field>
              <SubmitButton variant="secondary">Update listing</SubmitButton>
            </ActionForm>
          </Panel>

          <Facts
            items={[
              ["Slug", <Mono key="s">{app.slug}</Mono>],
              ["Created", formatDate(app.created_at)],
              ["Updated", relativeTime(app.updated_at)],
            ]}
          />
        </aside>
      </div>
    </div>
  );
}
