import { AppIcon } from "@/components/catalogue/app-icon";
import { Select, TextInput } from "@/components/admin/fields";
import { List, Mono, PageHeader, Row, StatusPill, relativeTime } from "@/components/admin/ui";
import { Button } from "@/components/ui/button";
import { listAdminApps } from "@/lib/admin/queries";
import { requireStaffPage } from "@/lib/auth";
import { firstValues } from "@/lib/validation/catalogue";
import type { ModerationStatus, RightsStatus } from "@/types/database";

export const metadata = { title: "Apps" };

const moderation = ["pending", "approved", "rejected", "removed"] as const;
const rights = ["open_source", "authorized_modified", "unverified"] as const;

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default async function AdminAppsPage({ searchParams }: Props) {
  const { supabase } = await requireStaffPage("moderator", "/admin/apps");
  const raw = firstValues(await searchParams);
  const filter = {
    q: raw.q?.slice(0, 100) || undefined,
    moderation: (moderation as readonly string[]).includes(raw.moderation ?? "") ? (raw.moderation as ModerationStatus) : undefined,
    rights: (rights as readonly string[]).includes(raw.rights ?? "") ? (raw.rights as RightsStatus) : undefined,
  };
  const apps = await listAdminApps(supabase, filter);
  return (
    <div className="space-y-5">
      <PageHeader title="Apps" description="Every app in any state. Approved apps with unverified rights are listed as metadata only." />
      <form className="flex flex-wrap gap-2" role="search">
        <TextInput name="q" defaultValue={filter.q} placeholder="Name or bundle ID" className="max-w-xs" />
        <Select name="moderation" defaultValue={filter.moderation ?? ""} className="w-40">
          <option value="">Any listing</option>
          {moderation.map((m) => <option key={m} value={m}>{m}</option>)}
        </Select>
        <Select name="rights" defaultValue={filter.rights ?? ""} className="w-48">
          <option value="">Any rights</option>
          {rights.map((r) => <option key={r} value={r}>{r.replaceAll("_", " ")}</option>)}
        </Select>
        <Button type="submit" variant="secondary" className="h-11">Filter</Button>
      </form>
      <List empty="No apps match.">
        {apps.map((app) => (
          <Row
            key={app.id}
            href={`/admin/apps/${app.id}`}
            title={
              <span className="flex items-center gap-3">
                <AppIcon name={app.name} src={app.icon_url} size="sm" className="size-8 rounded-[8px] text-sm" />
                {app.name}
                {app.is_featured ? <span className="text-xs text-accent">featured</span> : null}
              </span>
            }
            meta={
              <>
                <Mono>{app.bundle_id}</Mono>
                <span>updated {relativeTime(app.updated_at)}</span>
              </>
            }
            trailing={
              <>
                <StatusPill status={app.moderation_status} />
                <StatusPill status={app.rights_status} />
              </>
            }
          />
        ))}
      </List>
    </div>
  );
}
