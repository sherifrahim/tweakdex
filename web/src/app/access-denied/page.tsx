import type { Metadata } from "next";
import Link from "next/link";
import { site } from "@/config/site";

export const metadata: Metadata = { title: "No access", robots: { index: false } };

export default function AccessDeniedPage() {
  return (
    <div className="mx-auto max-w-sm space-y-4 pt-8">
      <h1 className="font-display text-3xl font-semibold tracking-tight">No access</h1>
      <p className="text-sm text-muted">
        {site.name} is private for now. The account you used is not on the access list, so it has been signed out.
      </p>
      <Link href="/sign-in" className="inline-block text-sm underline hover:text-foreground">
        Sign in with another address
      </Link>
    </div>
  );
}
