import type { NextRequest } from "next/server";
import { assertSameOrigin, readJson, requireUser } from "@/lib/api/guard";
import { handle, ok } from "@/lib/api/respond";
import { idParam, noStore, parseBody, type IdContext } from "@/lib/api/route-helpers";
import { takeDownArtifact } from "@/lib/distribution/commands";
import { takedownSchema } from "@/lib/validation/distribution";

/** Withdraws one package at once and queues the purge of its file. */
export const POST = handle(async (request: NextRequest, context: IdContext) => {
  assertSameOrigin(request);
  const id = await idParam(context, "Package");
  const { supabase } = await requireUser("moderator");
  const input = parseBody(takedownSchema, await readJson(request));
  return ok(await takeDownArtifact(supabase, id, input), undefined, noStore);
});
