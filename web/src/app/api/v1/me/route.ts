import type { NextRequest } from "next/server";
import { assertSameOrigin, readJson, requireUser } from "@/lib/api/guard";
import { fromPostgresError, handle, ok, validationError } from "@/lib/api/respond";
import { profileUpdateSchema } from "@/lib/validation/account";

const columns = "id, username, display_name, avatar_url, role, created_at";

export const GET = handle(async () => {
  const { supabase, userId } = await requireUser();
  const { data, error } = await supabase.from("profiles").select(columns).eq("id", userId).single();
  if (error) throw fromPostgresError(error);
  return ok(data, undefined, { headers: { "Cache-Control": "private, no-store" } });
});

export const PATCH = handle(async (request: NextRequest) => {
  assertSameOrigin(request);
  const { supabase, userId } = await requireUser();
  const parsed = profileUpdateSchema.safeParse(await readJson(request));
  if (!parsed.success) return validationError(parsed.error);
  const { data, error } = await supabase.from("profiles").update(parsed.data).eq("id", userId).select(columns).single();
  if (error) throw fromPostgresError(error);
  return ok(data, undefined, { headers: { "Cache-Control": "private, no-store" } });
});
