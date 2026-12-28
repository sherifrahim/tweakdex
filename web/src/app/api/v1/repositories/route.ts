import { handle, ok } from "@/lib/api/respond";
import { requireSupabase } from "@/lib/api/guard";
import { listPublicRepositories } from "@/lib/repositories/queries";

export const GET = handle(async () => {
  const supabase = await requireSupabase();
  return ok(await listPublicRepositories(supabase), undefined, { headers: { "Cache-Control": "private, max-age=60" } });
});
