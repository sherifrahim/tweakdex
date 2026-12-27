import type { NextRequest } from "next/server";
import { assertSameOrigin, readJson, requireUser } from "@/lib/api/guard";
import { handle, ok } from "@/lib/api/respond";
import { noStore, parseBody } from "@/lib/api/route-helpers";
import { markNotificationsRead } from "@/lib/library/queries";
import { markReadSchema } from "@/lib/validation/library";

/** Marks the given notifications, or all of them when no ids are sent, as read. */
export const POST = handle(async (request: NextRequest) => {
  assertSameOrigin(request);
  const { supabase } = await requireUser();
  const { ids } = parseBody(markReadSchema, await readJson(request, 32_000));
  return ok({ marked: await markNotificationsRead(supabase, ids ?? null) }, undefined, noStore);
});
