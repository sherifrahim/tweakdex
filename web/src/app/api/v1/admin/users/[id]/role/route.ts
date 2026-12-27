import type { NextRequest } from "next/server";
import { setUserRole } from "@/lib/admin/commands";
import { assertSameOrigin, readJson, requireUser } from "@/lib/api/guard";
import { handle, ok } from "@/lib/api/respond";
import { idParam, noStore, parseBody, type IdContext } from "@/lib/api/route-helpers";
import { roleChangeSchema } from "@/lib/validation/moderation";

export const PATCH = handle(async (request: NextRequest, context: IdContext) => {
  assertSameOrigin(request);
  const id = await idParam(context, "User");
  const { supabase } = await requireUser("admin");
  const { role } = parseBody(roleChangeSchema, await readJson(request));
  return ok(await setUserRole(supabase, id, role), undefined, noStore);
});
