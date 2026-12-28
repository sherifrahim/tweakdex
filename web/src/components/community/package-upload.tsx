"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { sha256Blob } from "@/lib/sha256";

const MAX_BYTES = 4 * 1024 ** 3;

type Step = { kind: "idle" } | { kind: "busy"; label: string } | { kind: "done" } | { kind: "error"; message: string };

async function apiError(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { error?: { message?: string } };
    return body.error?.message ?? `The server answered ${response.status}.`;
  } catch {
    return `The server answered ${response.status}.`;
  }
}

/**
 * Attaches a package to one of the user's own app submissions: hash the file here, ask the API for a
 * presigned PUT that accepts only that exact file, send it straight to quarantine storage, then confirm.
 * The worker re-hashes and inspects it; nothing is published without a staff decision.
 */
export function PackageUpload({ submissionId }: { submissionId: string }) {
  const router = useRouter();
  const [file, setFile] = useState<File | null>(null);
  const [step, setStep] = useState<Step>({ kind: "idle" });

  async function upload() {
    if (!file) return;
    if (file.size < 1 || file.size > MAX_BYTES) return setStep({ kind: "error", message: "Packages must be between 1 byte and 4 GB." });
    try {
      setStep({ kind: "busy", label: "Checking the file" });
      const sha256 = await sha256Blob(file, (f) => setStep({ kind: "busy", label: `Checking the file (${Math.round(f * 100)}%)` }));

      setStep({ kind: "busy", label: "Preparing the upload" });
      const ticket = await fetch("/api/v1/uploads", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ submission_id: submissionId, sha256, size_bytes: file.size }),
      });
      if (!ticket.ok) return setStep({ kind: "error", message: await apiError(ticket) });
      const { data } = (await ticket.json()) as {
        data: { artifact_id: string; upload: { url: string; method: string; headers: Record<string, string> } };
      };

      setStep({ kind: "busy", label: "Uploading" });
      // The browser sets Content-Length itself; it is still covered by the signature.
      const headers = Object.fromEntries(Object.entries(data.upload.headers).filter(([k]) => k.toLowerCase() !== "content-length"));
      const put = await fetch(data.upload.url, { method: data.upload.method, headers, body: file, credentials: "omit" });
      if (!put.ok) return setStep({ kind: "error", message: `Storage refused the file (status ${put.status}).` });

      setStep({ kind: "busy", label: "Confirming" });
      const done = await fetch(`/api/v1/uploads/${data.artifact_id}/complete`, { method: "POST" });
      if (!done.ok) return setStep({ kind: "error", message: await apiError(done) });
      setStep({ kind: "done" });
      router.refresh();
    } catch {
      setStep({ kind: "error", message: "The upload did not finish. Check your connection and try again." });
    }
  }

  if (step.kind === "done") return <p className="text-xs text-muted">Package received. It will be inspected and scanned.</p>;
  return (
    <div className="flex w-full flex-wrap items-center gap-2">
      <input
        type="file"
        accept=".ipa,application/octet-stream"
        onChange={(e) => setFile(e.target.files?.[0] ?? null)}
        className="max-w-full text-xs"
        disabled={step.kind === "busy"}
      />
      <Button size="sm" variant="secondary" onClick={upload} disabled={!file || step.kind === "busy"}>
        {step.kind === "busy" ? step.label : "Attach package"}
      </Button>
      {step.kind === "error" ? <p className="w-full text-xs text-danger">{step.message}</p> : null}
    </div>
  );
}
