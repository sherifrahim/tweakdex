import type { NextRequest } from "next/server";
import { assertSameOrigin, requireUser } from "@/lib/api/guard";
import { ApiError, fromPostgresError, handle, ok } from "@/lib/api/respond";
import { uuidSchema } from "@/lib/validation/catalogue";

type Context = { params: Promise<{ appId: string }> };

async function parseAppId(context: Context): Promise<string> {
  const parsed = uuidSchema.safeParse((await context.params).appId);
  if (!parsed.success) throw new ApiError("not_found", "App not found.");
  return parsed.data;
}

export const PUT = handle(async (request: NextRequest, context: Context) => {
  assertSameOrigin(request);
  const appId = await parseAppId(context);
  const { supabase, userId } = await requireUser();
  const { error } = await supabase
    .from("favorites")
    .upsert({ user_id: userId, app_id: appId }, { onConflict: "user_id,app_id", ignoreDuplicates: true });
  // RLS rejects favourites for apps the user cannot see, which we report as not found.
  if (error) throw error.code === "42501" ? new ApiError("not_found", "App not found.") : fromPostgresError(error);
  return ok({ app_id: appId, saved: true }, undefined, { headers: { "Cache-Control": "no-store" } });
});

export const DELETE = handle(async (request: NextRequest, context: Context) => {
  assertSameOrigin(request);
  const appId = await parseAppId(context);
  const { supabase, userId } = await requireUser();
  const { error } = await supabase.from("favorites").delete().eq("user_id", userId).eq("app_id", appId);
  if (error) throw fromPostgresError(error);
  return ok({ app_id: appId, saved: false }, undefined, { headers: { "Cache-Control": "no-store" } });
});
