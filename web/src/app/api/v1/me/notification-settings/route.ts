import type { NextRequest } from "next/server";
import { assertSameOrigin, readJson, requireUser } from "@/lib/api/guard";
import { handle, ok } from "@/lib/api/respond";
import { noStore, parseBody } from "@/lib/api/route-helpers";
import { getNotificationSettings, saveNotificationSettings } from "@/lib/library/queries";
import { notificationSettingsSchema } from "@/lib/validation/library";

export const GET = handle(async () => {
  const { supabase, userId } = await requireUser();
  return ok(await getNotificationSettings(supabase, userId), undefined, noStore);
});

export const PUT = handle(async (request: NextRequest) => {
  assertSameOrigin(request);
  const { supabase, userId } = await requireUser();
  const settings = parseBody(notificationSettingsSchema, await readJson(request));
  await saveNotificationSettings(supabase, userId, settings);
  return ok(await getNotificationSettings(supabase, userId), undefined, noStore);
});
