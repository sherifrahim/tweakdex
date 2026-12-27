"use client";

import { useState } from "react";
import { reportAppAction } from "@/app/submit/actions";
import { ActionForm, SubmitButton } from "@/components/admin/action-form";
import { Field, Select, TextArea } from "@/components/admin/fields";

export function ReportForm({ appId }: { appId: string }) {
  const [open, setOpen] = useState(false);
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="text-sm text-subtle underline-offset-4 hover:text-foreground hover:underline">
        Report this listing
      </button>
    );
  }
  return (
    <ActionForm action={reportAppAction} hidden={{ app_id: appId }} className="rounded-card border bg-surface p-4">
      <Field label="Reason">
        <Select name="reason" defaultValue="broken">
          <option value="copyright">Copyright or redistribution</option>
          <option value="malware">Malware or unsafe behaviour</option>
          <option value="broken">Broken or outdated</option>
          <option value="misleading">Misleading listing</option>
          <option value="other">Something else</option>
        </Select>
      </Field>
      <Field label="Details" hint="At least 10 characters. Rights holders: include how to reach you.">
        <TextArea name="details" rows={3} required minLength={10} maxLength={4000} />
      </Field>
      <SubmitButton size="sm">Send report</SubmitButton>
    </ActionForm>
  );
}
