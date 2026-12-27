"use server";

import { redirect } from "next/navigation";
import { publicEnv } from "@/lib/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { safeNextPath, signInSchema } from "@/lib/validation/account";

export type SignInState = { status: "idle" | "sent" | "error"; message?: string };

function callbackUrl(next: string): string {
  const url = new URL("/auth/callback", publicEnv.NEXT_PUBLIC_SITE_URL);
  url.searchParams.set("next", safeNextPath(next));
  return url.toString();
}

export async function sendMagicLink(_prev: SignInState, formData: FormData): Promise<SignInState> {
  const parsed = signInSchema.safeParse({
    email: formData.get("email"),
    next: formData.get("next") || undefined,
  });
  if (!parsed.success) return { status: "error", message: "Enter a valid email address." };

  const supabase = await createSupabaseServerClient();
  if (!supabase) return { status: "error", message: "Sign-in is not available until the database is connected." };

  const { error } = await supabase.auth.signInWithOtp({
    email: parsed.data.email,
    options: { emailRedirectTo: callbackUrl(parsed.data.next ?? "/library"), shouldCreateUser: true },
  });
  // Same message whether or not the address exists, so the form cannot be used to probe accounts.
  if (error && error.status !== 400) return { status: "error", message: "We could not send the link. Try again shortly." };
  return { status: "sent", message: "Check your inbox for a sign-in link." };
}

export async function signInWithGitHub(formData: FormData): Promise<void> {
  const next = safeNextPath(typeof formData.get("next") === "string" ? (formData.get("next") as string) : "/library");
  const supabase = await createSupabaseServerClient();
  if (!supabase) redirect("/sign-in?error=not_configured");
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: "github",
    options: { redirectTo: callbackUrl(next) },
  });
  if (error || !data.url) redirect("/sign-in?error=oauth");
  redirect(data.url as never);
}
