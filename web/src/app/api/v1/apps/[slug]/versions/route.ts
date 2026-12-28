import type { NextRequest } from "next/server";
import { requireSupabase } from "@/lib/api/guard";
import { ApiError, fromPostgresError, handle, ok, validationError } from "@/lib/api/respond";
import { getAppRights, listVersions } from "@/lib/catalogue/queries";
import { firstValues, slugSchema, versionsQuerySchema } from "@/lib/validation/catalogue";

type Context = { params: Promise<{ slug: string }> };

/** Version history, newest first, keyset paginated. Query: cursor, limit (1 to 50, default 20). */
export const GET = handle(async (request: NextRequest, context: Context) => {
  const slug = slugSchema.safeParse((await context.params).slug);
  if (!slug.success) throw new ApiError("not_found", "App not found.");
  const parsed = versionsQuerySchema.safeParse(firstValues(request.nextUrl.searchParams));
  if (!parsed.success) return validationError(parsed.error);
  const supabase = await requireSupabase();
  try {
    const app = await getAppRights(supabase, slug.data);
    if (!app) throw new ApiError("not_found", "App not found.");
    const page = await listVersions(supabase, app, parsed.data);
    return ok(page.items, { next_cursor: page.nextCursor }, { headers: { "Cache-Control": "private, max-age=30" } });
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw fromPostgresError(error as { code?: string });
  }
});
