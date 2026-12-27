import Link from "next/link";
import { Mono, PageHeader, Pill } from "@/components/admin/ui";
import { listAudit, personLabel } from "@/lib/admin/queries";
import { requireStaffPage } from "@/lib/auth";
import { firstValues } from "@/lib/validation/catalogue";
import { auditQuerySchema } from "@/lib/validation/moderation";

export const metadata = { title: "Audit log" };

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

function changedKeys(before: Record<string, unknown> | null, after: Record<string, unknown> | null): string[] {
  if (!before || !after) return [];
  const ignore = new Set(["updated_at"]);
  return Object.keys(after).filter((k) => !ignore.has(k) && JSON.stringify(before[k]) !== JSON.stringify(after[k]));
}

export default async function AuditPage({ searchParams }: Props) {
  const { supabase } = await requireStaffPage("admin", "/admin/audit");
  const raw = firstValues(await searchParams);
  const parsed = auditQuerySchema.safeParse({
    before: raw.before, entity_type: raw.entity_type, entity_id: raw.entity_id, actor_id: raw.actor_id, limit: raw.limit,
  });
  const query = parsed.success ? parsed.data : { limit: 50 };
  const { entries, nextBefore } = await listAudit(supabase, query);
  const keep = { entity_type: query.entity_type, entity_id: query.entity_id, actor_id: query.actor_id };
  const clean = Object.fromEntries(Object.entries(keep).filter(([, v]) => v)) as Record<string, string>;

  return (
    <div className="space-y-5">
      <PageHeader title="Audit log" description="Append-only. Row changes come from database triggers. Moderation entries carry the reviewer's notes." />
      {Object.keys(clean).length ? (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          {Object.entries(clean).map(([k, v]) => <Pill key={k}>{k}: {v}</Pill>)}
          <Link href="/admin/audit" className="text-accent hover:underline">Clear filters</Link>
        </div>
      ) : null}
      <ol className="divide-y overflow-hidden rounded-card border bg-surface">
        {entries.length === 0 ? <li className="px-4 py-10 text-center text-sm text-muted">No entries.</li> : null}
        {entries.map((e) => {
          const changed = changedKeys(e.before, e.after);
          return (
            <li key={e.id} className="px-4 py-3 text-sm">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="font-medium">{e.action}</span>
                <Link href={{ pathname: "/admin/audit", query: { entity_type: e.entity_type } }} className="text-xs text-subtle hover:text-foreground">{e.entity_type}</Link>
                {e.entity_id ? (
                  <Link href={{ pathname: "/admin/audit", query: { entity_id: e.entity_id } }} className="text-xs text-subtle hover:text-foreground"><Mono>{e.entity_id.slice(0, 8)}</Mono></Link>
                ) : null}
                <span className="ml-auto text-xs text-subtle">
                  {e.actor_id ? (
                    <Link href={{ pathname: "/admin/audit", query: { actor_id: e.actor_id } }} className="hover:text-foreground">{personLabel(e.actor)}</Link>
                  ) : (
                    "system"
                  )}{" "}
                  · <time dateTime={e.created_at}>{new Date(e.created_at).toISOString().replace("T", " ").slice(0, 19)} UTC</time>
                </span>
              </div>
              {changed.length ? <div className="mt-1 text-xs text-muted">changed: {changed.slice(0, 8).join(", ")}</div> : null}
              <details className="mt-1">
                <summary className="cursor-pointer text-xs text-subtle">Details</summary>
                <pre className="mt-2 max-h-80 overflow-auto rounded-xl bg-surface-raised p-3 font-mono text-[11px] leading-5">
                  {JSON.stringify({ before: e.before, after: e.after }, null, 2)}
                </pre>
              </details>
            </li>
          );
        })}
      </ol>
      {nextBefore ? (
        <Link href={{ pathname: "/admin/audit", query: { ...clean, before: String(nextBefore) } }} className="inline-flex h-10 items-center rounded-full border px-4 text-sm hover:bg-surface-raised">
          Older entries
        </Link>
      ) : null}
    </div>
  );
}
