import { NextResponse } from "next/server";
import { supabaseConfig } from "@/lib/env";

export const dynamic = "force-dynamic";

export function GET() {
  return NextResponse.json(
    { status: "ok", supabase: supabaseConfig() ? "configured" : "not_configured" },
    { headers: { "Cache-Control": "no-store" } },
  );
}
