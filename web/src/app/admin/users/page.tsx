import { setRoleAction } from "@/app/admin/actions";
import { ActionForm, SubmitButton } from "@/components/admin/action-form";
import { Select, TextInput } from "@/components/admin/fields";
import { List, Mono, PageHeader, StatusPill, relativeTime } from "@/components/admin/ui";
import { Button } from "@/components/ui/button";
import { listUsers } from "@/lib/admin/queries";
import { requireStaffPage } from "@/lib/auth";
import { firstValues } from "@/lib/validation/catalogue";
import type { UserRole } from "@/types/database";

export const metadata = { title: "People" };

const roles: UserRole[] = ["user", "moderator", "admin"];
type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default async function UsersPage({ searchParams }: Props) {
  const { supabase, userId } = await requireStaffPage("admin", "/admin/users");
  const raw = firstValues(await searchParams);
  const role = roles.find((r) => r === raw.role);
  const users = await listUsers(supabase, { q: raw.q?.slice(0, 64) || undefined, role });
  return (
    <div className="space-y-5">
      <PageHeader title="People" description="Administrators only. You cannot change your own role, so an admin cannot lock themselves out." />
      <form className="flex flex-wrap gap-2" role="search">
        <TextInput name="q" defaultValue={raw.q ?? ""} placeholder="Username or name" className="max-w-xs" />
        <Select name="role" defaultValue={role ?? ""} className="w-40">
          <option value="">Any role</option>
          {roles.map((r) => <option key={r} value={r}>{r}</option>)}
        </Select>
        <Button type="submit" variant="secondary" className="h-11">Filter</Button>
      </form>
      <List empty="Nobody matches.">
        {users.map((u) => (
          <div key={u.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
            <div className="min-w-0 flex-1">
              <div className="text-sm font-medium">{u.display_name ?? (u.username ? `@${u.username}` : "No name")}</div>
              <div className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-subtle">
                <Mono>{u.id}</Mono>
                <span>joined {relativeTime(u.created_at)}</span>
              </div>
            </div>
            <StatusPill status={u.role === "user" ? null : u.role} />
            {u.id === userId ? (
              <span className="text-xs text-subtle">you</span>
            ) : (
              <ActionForm action={setRoleAction} hidden={{ id: u.id }} className="flex items-center gap-2 space-y-0">
                <Select name="role" defaultValue={u.role} className="h-9 w-32 text-sm">
                  {roles.map((r) => <option key={r} value={r}>{r}</option>)}
                </Select>
                <SubmitButton size="sm" variant="secondary">Set</SubmitButton>
              </ActionForm>
            )}
          </div>
        ))}
      </List>
    </div>
  );
}
