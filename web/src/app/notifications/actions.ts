"use server";

import { revalidatePath } from "next/cache";
import { parseOrThrow, runAction, type ActionState } from "@/lib/admin/action-state";
import { requireUser } from "@/lib/api/guard";
import { markNotificationsRead, saveNotificationSettings } from "@/lib/library/queries";
import { uuidSchema } from "@/lib/validation/catalogue";
import { notificationSettingsSchema } from "@/lib/validation/library";

export async function markAllReadAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const { supabase } = await requireUser();
    const id = form.get("id");
    const count = await markNotificationsRead(supabase, id ? [parseOrThrow(uuidSchema, id)] : null);
    revalidatePath("/", "layout");
    return count === 1 ? "Marked as read." : `${count} marked as read.`;
  });
}

export async function saveSettingsAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const { supabase, userId } = await requireUser();
    const settings = parseOrThrow(notificationSettingsSchema, {
      in_app: form.get("in_app") === "on",
      email_digest: form.get("email_digest"),
    });
    await saveNotificationSettings(supabase, userId, settings);
    revalidatePath("/library");
    return settings.email_digest === "off"
      ? "Saved."
      : "Saved. Email digests start once mail delivery is set up for this site.";
  });
}
