import type { NextRequest } from "next/server";
import { assertSameOrigin, requireUser } from "@/lib/api/guard";
import { handle, ok } from "@/lib/api/respond";
import { idParam, noStore, type IdContext } from "@/lib/api/route-helpers";
import { completeUpload } from "@/lib/distribution/commands";

/** Confirms an upload arrived with its declared size and queues inspection. The worker re-hashes it. */
export const POST = handle(async (request: NextRequest, context: IdContext) => {
  assertSameOrigin(request);
  const id = await idParam(context, "Upload");
  const { supabase } = await requireUser();
  return ok(await completeUpload(supabase, id), undefined, { status: 202, ...noStore });
});
