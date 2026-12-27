import type { NextRequest } from "next/server";
import { assertSameOrigin, requireUser } from "@/lib/api/guard";
import { handle, ok } from "@/lib/api/respond";
import { idParam, noStore, type IdContext } from "@/lib/api/route-helpers";
import { withdrawSubmission } from "@/lib/community/commands";

/** Withdraw an own submission that is not yet in review. */
export const DELETE = handle(async (request: NextRequest, context: IdContext) => {
  assertSameOrigin(request);
  const id = await idParam(context, "Submission");
  const { supabase, userId } = await requireUser();
  await withdrawSubmission(supabase, userId, id);
  return ok({ id, status: "withdrawn" }, undefined, noStore);
});
