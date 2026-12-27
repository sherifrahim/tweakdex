import type { NextRequest } from "next/server";
import { requestRepositorySync } from "@/lib/admin/commands";
import { assertSameOrigin, requireUser } from "@/lib/api/guard";
import { handle, ok } from "@/lib/api/respond";
import { idParam, noStore, type IdContext } from "@/lib/api/route-helpers";

export const POST = handle(async (request: NextRequest, context: IdContext) => {
  assertSameOrigin(request);
  const id = await idParam(context, "Repository");
  const { supabase } = await requireUser("moderator");
  return ok({ job_id: await requestRepositorySync(supabase, id) }, undefined, { status: 202, ...noStore });
});
