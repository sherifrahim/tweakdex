import { NextResponse, type NextRequest } from "next/server";
import { assertSameOrigin } from "@/lib/api/guard";
import { ApiError, fail } from "@/lib/api/respond";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function POST(request: NextRequest) {
  try {
    assertSameOrigin(request);
  } catch (error) {
    if (error instanceof ApiError) return fail(error.code, error.message);
    throw error;
  }
  const supabase = await createSupabaseServerClient();
  if (supabase) await supabase.auth.signOut();
  return NextResponse.redirect(new URL("/", request.nextUrl.origin), { status: 303 });
}
