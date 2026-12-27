import type { NextRequest } from "next/server";
import { resolveReport } from "@/lib/admin/commands";
import { assertSameOrigin, readJson, requireUser } from "@/lib/api/guard";
import { handle, ok } from "@/lib/api/respond";
import { idParam, noStore, parseBody, type IdContext } from "@/lib/api/route-helpers";
import { reportDecisionSchema } from "@/lib/validation/moderation";

export const POST = handle(async (request: NextRequest, context: IdContext) => {
  assertSameOrigin(request);
  const id = await idParam(context, "Report");
  const { supabase } = await requireUser("moderator");
  const input = parseBody(reportDecisionSchema, await readJson(request));
  return ok(await resolveReport(supabase, id, input), undefined, noStore);
});
