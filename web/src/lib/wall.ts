import { NextResponse, type NextRequest } from "next/server";
import type { WallDecision } from "./access";
import { isApiPath } from "./access";

const noStore = { "Cache-Control": "no-store" };

/** The response for a request the wall stops. Returns null when the request may continue. */
export function wallResponse(request: NextRequest, decision: WallDecision): NextResponse | null {
  if (decision === "pass") return null;
  const { pathname, search } = request.nextUrl;
  if (isApiPath(pathname)) {
    return decision === "sign_in"
      ? NextResponse.json({ error: { code: "unauthenticated", message: "Sign in to continue." } }, { status: 401, headers: noStore })
      : NextResponse.json({ error: { code: "forbidden", message: "This account does not have access." } }, { status: 403, headers: noStore });
  }
  if (decision === "deny") return NextResponse.redirect(new URL("/access-denied", request.nextUrl.origin), { status: 303, headers: noStore });
  const target = new URL("/sign-in", request.nextUrl.origin);
  if (pathname !== "/") target.searchParams.set("next", `${pathname}${search}`);
  return NextResponse.redirect(target, { status: 303, headers: noStore });
}
