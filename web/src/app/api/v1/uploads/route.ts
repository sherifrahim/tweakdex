import type { NextRequest } from "next/server";
import { assertSameOrigin, readJson, requireUser } from "@/lib/api/guard";
import { handle, ok } from "@/lib/api/respond";
import { noStore, parseBody } from "@/lib/api/route-helpers";
import { requestUpload } from "@/lib/distribution/commands";
import { uploadRequestSchema } from "@/lib/validation/distribution";

/**
 * Starts a package upload for one of the caller's app or version submissions. Body: submission_id,
 * sha256 (hex) and size_bytes. Answers with a presigned PUT that accepts only that exact file, valid
 * for 15 minutes. Send the file with the returned method and headers, then call .../complete.
 */
export const POST = handle(async (request: NextRequest) => {
  assertSameOrigin(request);
  const { supabase } = await requireUser();
  const input = parseBody(uploadRequestSchema, await readJson(request));
  return ok(await requestUpload(supabase, input), undefined, { status: 201, ...noStore });
});
