import type { NextRequest } from "next/server";
import { assertSameOrigin, readJson, requireUser } from "@/lib/api/guard";
import { fromPostgresError, handle, ok } from "@/lib/api/respond";
import { noStore, parseBody } from "@/lib/api/route-helpers";
import { pushSubscriptionSchema, pushUnsubscribeSchema } from "@/lib/validation/push";

/** Saves this browser's push subscription (PushSubscription.toJSON()) for update alerts. */
export const POST = handle(async (request: NextRequest) => {
  assertSameOrigin(request);
  const { supabase } = await requireUser();
  const input = parseBody(pushSubscriptionSchema, await readJson(request, 4096));
  const { data, error } = await supabase.rpc("save_push_subscription", {
    p_endpoint: input.endpoint,
    p_p256dh: input.keys.p256dh,
    p_auth: input.keys.auth,
    p_user_agent: request.headers.get("user-agent")?.slice(0, 300) ?? null,
  });
  if (error) throw fromPostgresError(error);
  return ok({ id: data as string }, undefined, { status: 201, ...noStore });
});

/** Removes a subscription of the caller's (RLS limits the delete to their own rows). */
export const DELETE = handle(async (request: NextRequest) => {
  assertSameOrigin(request);
  const { supabase, userId } = await requireUser();
  const { endpoint } = parseBody(pushUnsubscribeSchema, await readJson(request, 2048));
  const { error } = await supabase.from("push_subscriptions").delete().eq("user_id", userId).eq("endpoint", endpoint);
  if (error) throw fromPostgresError(error);
  return ok({ removed: true }, undefined, noStore);
});
