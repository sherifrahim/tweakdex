import { requireSupabase } from "@/lib/api/guard";
import { fromPostgresError, handle, ok } from "@/lib/api/respond";
import { listCategories } from "@/lib/catalogue/queries";

export const GET = handle(async () => {
  const supabase = await requireSupabase();
  try {
    return ok(await listCategories(supabase), undefined, { headers: { "Cache-Control": "private, max-age=300" } });
  } catch (error) {
    throw fromPostgresError(error as { code?: string });
  }
});
