import { requireUser } from "@/lib/api/guard";
import { fromPostgresError, handle, ok } from "@/lib/api/respond";
import { listFavorites } from "@/lib/catalogue/queries";

export const GET = handle(async () => {
  const { supabase, userId } = await requireUser();
  try {
    return ok(await listFavorites(supabase, userId), undefined, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    throw fromPostgresError(error as { code?: string });
  }
});
