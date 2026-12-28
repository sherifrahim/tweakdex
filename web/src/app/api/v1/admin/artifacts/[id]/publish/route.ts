import type { NextRequest } from "next/server";
import { assertSameOrigin, readJson, requireUser } from "@/lib/api/guard";
import { handle, ok } from "@/lib/api/respond";
import { idParam, noStore, parseBody, type IdContext } from "@/lib/api/route-helpers";
import { publishArtifact } from "@/lib/distribution/commands";
import { publishSchema } from "@/lib/validation/distribution";

/** Staff decision to publish a package that passed inspection and scanning. The worker then promotes it. */
export const POST = handle(async (request: NextRequest, context: IdContext) => {
  assertSameOrigin(request);
  const id = await idParam(context, "Package");
  const { supabase } = await requireUser("moderator");
  const input = parseBody(publishSchema, await readJson(request));
  return ok(await publishArtifact(supabase, id, input), undefined, { status: 202, ...noStore });
});
