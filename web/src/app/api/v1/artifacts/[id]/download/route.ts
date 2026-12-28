import { NextResponse, type NextRequest } from "next/server";
import { requireUser } from "@/lib/api/guard";
import { handle } from "@/lib/api/respond";
import { idParam, type IdContext } from "@/lib/api/route-helpers";
import { authorizeDownload } from "@/lib/distribution/commands";

/**
 * Checks the distribution gate in the database (published, verified rights, inspected, unencrypted,
 * scanned clean, not taken down), records the download, then redirects to a five-minute presigned URL.
 */
export const GET = handle(async (_request: NextRequest, context: IdContext) => {
  const id = await idParam(context, "Package");
  const { supabase } = await requireUser();
  const url = await authorizeDownload(supabase, id);
  return NextResponse.redirect(url, {
    status: 302,
    headers: { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" },
  });
});
