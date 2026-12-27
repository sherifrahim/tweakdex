import type { NextRequest } from "next/server";
import { decideSubmission } from "@/lib/admin/commands";
import { assertSameOrigin, readJson, requireUser } from "@/lib/api/guard";
import { handle, ok } from "@/lib/api/respond";
import { idParam, noStore, parseBody, type IdContext } from "@/lib/api/route-helpers";
import { submissionDecisionSchema } from "@/lib/validation/moderation";

export const POST = handle(async (request: NextRequest, context: IdContext) => {
  assertSameOrigin(request);
  const id = await idParam(context, "Submission");
  const { supabase } = await requireUser("moderator");
  const input = parseBody(submissionDecisionSchema, await readJson(request));
  return ok(await decideSubmission(supabase, id, input), undefined, noStore);
});
