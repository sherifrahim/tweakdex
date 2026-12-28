import type { NextRequest } from "next/server";
import { assertSameOrigin, readJson, requireUser } from "@/lib/api/guard";
import { handle, ok } from "@/lib/api/respond";
import { idParam, noStore, parseBody, type IdContext } from "@/lib/api/route-helpers";
import { takeDownApp } from "@/lib/distribution/commands";
import { takedownSchema } from "@/lib/validation/distribution";

/** Removes an app from the catalogue, withdraws and purges its packages and resolves the report, if given. */
export const POST = handle(async (request: NextRequest, context: IdContext) => {
  assertSameOrigin(request);
  const id = await idParam(context, "App");
  const { supabase } = await requireUser("moderator");
  const input = parseBody(takedownSchema, await readJson(request));
  return ok(await takeDownApp(supabase, id, input), undefined, noStore);
});
