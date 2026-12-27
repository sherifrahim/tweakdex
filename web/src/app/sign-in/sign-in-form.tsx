"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { sendMagicLink, signInWithGitHub, type SignInState } from "./actions";

const initial: SignInState = { status: "idle" };

export function SignInForm({ next }: { next: string }) {
  const [state, action, pending] = useActionState(sendMagicLink, initial);
  return (
    <div className="space-y-6">
      <form action={action} className="space-y-3">
        <input type="hidden" name="next" value={next} />
        <label className="block space-y-1.5">
          <span className="text-sm font-medium">Email</span>
          <Input type="email" name="email" required autoComplete="email" inputMode="email" placeholder="you@example.com" />
        </label>
        <Button type="submit" size="lg" className="w-full" disabled={pending}>
          {pending ? "Sending" : "Email me a sign-in link"}
        </Button>
        {state.message ? (
          <p role="status" className={state.status === "error" ? "text-sm text-danger" : "text-sm text-open"}>
            {state.message}
          </p>
        ) : null}
      </form>
      <div className="flex items-center gap-3 text-xs text-subtle">
        <span className="h-px flex-1 bg-border" /> or <span className="h-px flex-1 bg-border" />
      </div>
      <form action={signInWithGitHub}>
        <input type="hidden" name="next" value={next} />
        <Button type="submit" variant="secondary" size="lg" className="w-full">
          Continue with GitHub
        </Button>
      </form>
    </div>
  );
}
