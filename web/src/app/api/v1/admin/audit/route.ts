import type { NextRequest } from "next/server";
import { listAudit } from "@/lib/admin/queries";
import { requireUser } from "@/lib/api/guard";
import { handle, ok } from "@/lib/api/respond";
import { noStore, parseBody } from "@/lib/api/route-helpers";
import { firstValues } from "@/lib/validation/catalogue";
import { auditQuerySchema } from "@/lib/validation/moderation";

export const GET = handle(async (request: NextRequest) => {
  const { supabase } = await requireUser("admin");
  const query = parseBody(auditQuerySchema, firstValues(request.nextUrl.searchParams));
  const { entries, nextBefore } = await listAudit(supabase, query);
  return ok(entries, { next_before: nextBefore }, noStore);
});
