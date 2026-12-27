"use client";

import { useState, useTransition } from "react";
import { Bookmark, BookmarkCheck } from "lucide-react";
import { Button } from "@/components/ui/button";

export function SaveButton({ appId, initiallySaved }: { appId: string; initiallySaved: boolean }) {
  const [saved, setSaved] = useState(initiallySaved);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function toggle() {
    const next = !saved;
    setSaved(next);
    setError(null);
    startTransition(async () => {
      const response = await fetch(`/api/v1/me/favorites/${appId}`, { method: next ? "PUT" : "DELETE" });
      if (!response.ok) {
        setSaved(!next);
        setError(response.status === 401 ? "Sign in to save apps." : "Could not update your library.");
      }
    });
  }

  return (
    <div className="space-y-1">
      <Button type="button" variant="secondary" className="h-12 w-full" onClick={toggle} disabled={pending} aria-pressed={saved}>
        {saved ? <BookmarkCheck aria-hidden /> : <Bookmark aria-hidden />}
        {saved ? "In your library" : "Save to library"}
      </Button>
      {error ? <p className="text-center text-xs text-danger">{error}</p> : null}
    </div>
  );
}
