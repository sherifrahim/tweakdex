import type { NextRequest } from "next/server";
import { requireUser } from "@/lib/api/guard";
import { handle, ok } from "@/lib/api/respond";
import { noStore, parseBody } from "@/lib/api/route-helpers";
import { listNotifications } from "@/lib/library/queries";
import { firstValues } from "@/lib/validation/catalogue";
import { notificationsQuerySchema } from "@/lib/validation/library";

export const GET = handle(async (request: NextRequest) => {
  const { supabase, userId } = await requireUser();
  const query = parseBody(notificationsQuerySchema, firstValues(request.nextUrl.searchParams));
  const { items, nextBefore } = await listNotifications(supabase, userId, {
    before: query.before,
    limit: query.limit,
    unreadOnly: Boolean(query.unread),
  });
  return ok(items, { next_before: nextBefore }, noStore);
});
