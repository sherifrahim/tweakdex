import type { NextRequest } from "next/server";
import { requireSupabase } from "@/lib/api/guard";
import { ApiError, handle, ok } from "@/lib/api/respond";
import { getPublicRepository } from "@/lib/repositories/queries";
import { slugSchema } from "@/lib/validation/catalogue";

type Context = { params: Promise<{ slug: string }> };

export const GET = handle(async (_request: NextRequest, context: Context) => {
  const slug = slugSchema.safeParse((await context.params).slug);
  if (!slug.success) throw new ApiError("not_found", "Repository not found.");
  const supabase = await requireSupabase();
  const result = await getPublicRepository(supabase, slug.data);
  if (!result) throw new ApiError("not_found", "Repository not found.");
  return ok(result, undefined, { headers: { "Cache-Control": "public, max-age=60, s-maxage=300" } });
});
