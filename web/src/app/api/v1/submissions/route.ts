import type { NextRequest } from "next/server";
import { assertSameOrigin, readJson, requireUser } from "@/lib/api/guard";
import { handle, ok } from "@/lib/api/respond";
import { noStore, parseBody } from "@/lib/api/route-helpers";
import { createAppSubmission, createRepositorySubmission, listOwnSubmissions } from "@/lib/community/commands";
import { submissionCreateSchema } from "@/lib/validation/moderation";

export const GET = handle(async () => {
  const { supabase, userId } = await requireUser();
  return ok(await listOwnSubmissions(supabase, userId), undefined, noStore);
});

export const POST = handle(async (request: NextRequest) => {
  assertSameOrigin(request);
  const { supabase, userId } = await requireUser();
  const input = parseBody(submissionCreateSchema, await readJson(request, 64_000));
  const created =
    input.kind === "new_app"
      ? await createAppSubmission(supabase, userId, input)
      : await createRepositorySubmission(supabase, input);
  return ok(created, undefined, { status: 201, ...noStore });
});
