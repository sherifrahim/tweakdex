"use client";

import { EmptyState } from "@/components/catalogue/empty-state";
import { Button } from "@/components/ui/button";

// Shown when a page fails to render, for example when the database cannot be reached.
// The error message is not displayed, so internal details never reach visitors.
export default function ErrorPage({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <EmptyState
      title="The catalogue is unavailable right now"
      action={
        <Button type="button" onClick={reset}>
          Try again
        </Button>
      }
    >
      We could not reach the database. Nothing was lost. Try again in a moment.
    </EmptyState>
  );
}
