import type { NextRequest } from "next/server";
import { assertSameOrigin, readJson, requireUser } from "@/lib/api/guard";
import { handle, ok } from "@/lib/api/respond";
import { noStore, parseBody } from "@/lib/api/route-helpers";
import { createReport } from "@/lib/community/commands";
import { reportCreateSchema } from "@/lib/validation/moderation";

export const POST = handle(async (request: NextRequest) => {
  assertSameOrigin(request);
  const { supabase, userId } = await requireUser();
  const input = parseBody(reportCreateSchema, await readJson(request));
  return ok(await createReport(supabase, userId, input), undefined, { status: 201, ...noStore });
});
