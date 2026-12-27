import type { NextRequest } from "next/server";
import { reviewRepository } from "@/lib/admin/commands";
import { assertSameOrigin, readJson, requireUser } from "@/lib/api/guard";
import { handle, ok } from "@/lib/api/respond";
import { idParam, noStore, parseBody, type IdContext } from "@/lib/api/route-helpers";
import { repositoryDecisionSchema } from "@/lib/validation/moderation";

export const POST = handle(async (request: NextRequest, context: IdContext) => {
  assertSameOrigin(request);
  const id = await idParam(context, "Repository");
  const { supabase } = await requireUser("moderator");
  const input = parseBody(repositoryDecisionSchema, await readJson(request));
  return ok(await reviewRepository(supabase, id, input), undefined, noStore);
});
