import { requireUser } from "@/lib/api/guard";
import { handle, ok } from "@/lib/api/respond";
import { noStore } from "@/lib/api/route-helpers";
import { listArtifactsNeedingAttention, listReports, listSubmissions, queueCounts } from "@/lib/admin/queries";

export const GET = handle(async () => {
  const { supabase } = await requireUser("moderator");
  const [counts, submissions, reports, artifacts] = await Promise.all([
    queueCounts(supabase),
    listSubmissions(supabase, ["submitted", "in_review"], 50),
    listReports(supabase, true, 50),
    listArtifactsNeedingAttention(supabase, 50),
  ]);
  return ok({ counts, submissions, reports, artifacts }, undefined, noStore);
});
