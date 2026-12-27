"use server";

import { revalidatePath } from "next/cache";
import { parseOrThrow, runAction, type ActionState } from "@/lib/admin/action-state";
import { requireUser } from "@/lib/api/guard";
import { createAppSubmission, createReport, createRepositorySubmission, withdrawSubmission } from "@/lib/community/commands";
import { uuidSchema } from "@/lib/validation/catalogue";
import { appSubmissionSchema, formToObject, reportCreateSchema, repositorySubmissionSchema } from "@/lib/validation/moderation";

export async function submitAppAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const { supabase, userId } = await requireUser();
    const input = parseOrThrow(appSubmissionSchema, { ...formToObject(form, { arrays: ["categories"] }), kind: "new_app" });
    await createAppSubmission(supabase, userId, input);
    revalidatePath("/submit");
    return "Thanks. Your submission is in the review queue.";
  });
}

export async function submitRepositoryAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const { supabase } = await requireUser();
    const input = parseOrThrow(repositorySubmissionSchema, { ...formToObject(form), kind: "repository" });
    await createRepositorySubmission(supabase, input);
    revalidatePath("/submit");
    return "Thanks. The source will be reviewed before it is ever fetched.";
  });
}

export async function withdrawSubmissionAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const { supabase, userId } = await requireUser();
    await withdrawSubmission(supabase, userId, parseOrThrow(uuidSchema, form.get("id")));
    revalidatePath("/submit");
    return "Withdrawn.";
  });
}

export async function reportAppAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const { supabase, userId } = await requireUser();
    const input = parseOrThrow(reportCreateSchema, formToObject(form));
    await createReport(supabase, userId, input);
    return "Report sent. A moderator will look at it.";
  });
}
