import { NextResponse, type NextRequest } from "next/server";
import { allowedEmailsFromEnv, isEmailAllowed } from "@/lib/access";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { safeNextPath } from "@/lib/validation/account";

// Completes the PKCE flow for magic links and OAuth.
export async function GET(request: NextRequest) {
  const url = request.nextUrl;
  const code = url.searchParams.get("code");
  const next = safeNextPath(url.searchParams.get("next"));
  const supabase = await createSupabaseServerClient();

  if (supabase && code && code.length <= 512) {
    const { data, error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) {
      // Private-site wall: an account outside ALLOWED_EMAILS is signed straight back out.
      if (!isEmailAllowed(data.user?.email, allowedEmailsFromEnv())) {
        await supabase.auth.signOut({ scope: "local" });
        return NextResponse.redirect(new URL("/access-denied", url.origin), { status: 303 });
      }
      return NextResponse.redirect(new URL(next, url.origin));
    }
  }
  return NextResponse.redirect(new URL("/sign-in?error=callback", url.origin));
}
