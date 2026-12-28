import type { NextRequest } from "next/server";
import { requireSupabase } from "@/lib/api/guard";
import { ApiError, fromPostgresError, handle, ok } from "@/lib/api/respond";
import { getAppBySlug } from "@/lib/catalogue/queries";
import { slugSchema } from "@/lib/validation/catalogue";

type Context = { params: Promise<{ slug: string }> };

export const GET = handle(async (_request: NextRequest, context: Context) => {
  const slug = slugSchema.safeParse((await context.params).slug);
  if (!slug.success) throw new ApiError("not_found", "App not found.");
  const supabase = await requireSupabase();
  let app;
  try {
    app = await getAppBySlug(supabase, slug.data);
  } catch (error) {
    throw fromPostgresError(error as { code?: string });
  }
  if (!app) throw new ApiError("not_found", "App not found.");
  return ok(app, undefined, { headers: { "Cache-Control": "private, max-age=30" } });
});
