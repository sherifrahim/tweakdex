import type { Metadata } from "next";
import { site } from "@/config/site";
import { safeNextPath } from "@/lib/validation/account";
import { SignInForm } from "./sign-in-form";

export const metadata: Metadata = { title: "Sign in" };

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

const errors: Record<string, string> = {
  not_configured: "Sign-in is not available until the database is connected.",
  oauth: "GitHub sign-in could not start. Try again.",
  callback: "That sign-in link is invalid or has expired.",
};

export default async function SignInPage({ searchParams }: Props) {
  const params = await searchParams;
  const next = safeNextPath(typeof params.next === "string" ? params.next : "/library");
  const error = typeof params.error === "string" ? errors[params.error] : undefined;
  return (
    <div className="mx-auto max-w-sm space-y-6 pt-8">
      <div>
        <h1 className="font-display text-3xl font-semibold tracking-tight">Sign in</h1>
        <p className="mt-1 text-sm text-muted">{site.name} is private for now. Sign in with an approved email address.</p>
      </div>
      {error ? <p className="rounded-xl border border-danger/40 bg-danger/10 p-3 text-sm text-danger">{error}</p> : null}
      <SignInForm next={next} />
    </div>
  );
}
