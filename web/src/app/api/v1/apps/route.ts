import type { NextRequest } from "next/server";
import { requireSupabase } from "@/lib/api/guard";
import { fromPostgresError, handle, ok, validationError } from "@/lib/api/respond";
import { searchApps } from "@/lib/catalogue/queries";
import { catalogueQuerySchema, firstValues } from "@/lib/validation/catalogue";

export const GET = handle(async (request: NextRequest) => {
  const parsed = catalogueQuerySchema.safeParse(firstValues(request.nextUrl.searchParams));
  if (!parsed.success) return validationError(parsed.error);
  const supabase = await requireSupabase();
  try {
    const page = await searchApps(supabase, parsed.data);
    return ok(page.items, { next_cursor: page.nextCursor }, { headers: { "Cache-Control": "private, max-age=30" } });
  } catch (error) {
    throw fromPostgresError(error as { code?: string });
  }
});
