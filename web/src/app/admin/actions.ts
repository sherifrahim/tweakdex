"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import {
  cancelJob,
  decideSubmission,
  linkRepositoryApp,
  rejectArtifact,
  requestRepositorySync,
  resolveReport,
  retryJob,
  reviewRepository,
  setAppListing,
  setAppRights,
  setUserRole,
  setVersionSource,
  updateApp,
} from "@/lib/admin/commands";
import { parseOrThrow, runAction, type ActionState } from "@/lib/admin/action-state";
import { publishArtifact, takeDownArtifact } from "@/lib/distribution/commands";
import { publishSchema, takedownSchema } from "@/lib/validation/distribution";
import { requireUser } from "@/lib/api/guard";
import { fromPostgresError } from "@/lib/api/respond";
import { uuidSchema } from "@/lib/validation/catalogue";
import {
  appEditSchema,
  categorySchema,
  formToObject,
  listingDecisionSchema,
  reportDecisionSchema,
  repositoryDecisionSchema,
  rightsDecisionSchema,
  roleChangeSchema,
  submissionDecisionSchema,
} from "@/lib/validation/moderation";

// Every action is a public POST endpoint, so each one checks the role again before doing anything.
// Next.js also rejects server action calls whose Origin does not match the host.

const id = (form: FormData, key = "id") => parseOrThrow(uuidSchema, form.get(key));
const refresh = () => revalidatePath("/admin", "layout");

export async function decideSubmissionAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const { supabase } = await requireUser("moderator");
    const submissionId = id(form);
    const input = parseOrThrow(submissionDecisionSchema, formToObject(form, { skip: ["id"] }));
    const result = await decideSubmission(supabase, submissionId, input);
    refresh();
    return input.decision === "start_review"
      ? "Marked as in review. You are the reviewer."
      : `Submission ${result?.status ?? "updated"}.`;
  });
}

export async function setRightsAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const { supabase } = await requireUser("moderator");
    const appId = id(form);
    const input = parseOrThrow(rightsDecisionSchema, formToObject(form, { skip: ["id"] }));
    await setAppRights(supabase, appId, input);
    refresh();
    return input.rights_status === "unverified"
      ? "Rights set to unverified. Any stored binaries are queued for removal."
      : "Rights verified and recorded with your evidence.";
  });
}

export async function setListingAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const { supabase } = await requireUser("moderator");
    const appId = id(form);
    const input = parseOrThrow(listingDecisionSchema, formToObject(form, { skip: ["id"], booleans: ["is_featured"] }));
    await setAppListing(supabase, appId, input);
    refresh();
    return "Listing updated.";
  });
}

export async function updateAppAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const { supabase } = await requireUser("moderator");
    const appId = id(form);
    const input = parseOrThrow(appEditSchema, formToObject(form, { skip: ["id"], arrays: ["categories"] }));
    await updateApp(supabase, appId, input);
    refresh();
    return "Details saved.";
  });
}

export async function resolveReportAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const { supabase } = await requireUser("moderator");
    const reportId = id(form);
    const input = parseOrThrow(reportDecisionSchema, formToObject(form, { skip: ["id"] }));
    await resolveReport(supabase, reportId, input);
    refresh();
    return `Report ${input.status}.`;
  });
}

export async function reviewRepositoryAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const { supabase } = await requireUser("moderator");
    const repositoryId = id(form);
    const input = parseOrThrow(repositoryDecisionSchema, formToObject(form, { skip: ["id"] }));
    await reviewRepository(supabase, repositoryId, input);
    refresh();
    return input.status === "active" ? "Repository approved. A sync is queued." : `Repository ${input.status}.`;
  });
}

export async function syncRepositoryAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const { supabase } = await requireUser("moderator");
    await requestRepositorySync(supabase, id(form));
    refresh();
    return "Sync queued. The worker picks it up on its next poll.";
  });
}

export async function setVersionSourceAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const { supabase } = await requireUser("moderator");
    const enabled = form.get("enabled") === "true";
    await setVersionSource(supabase, id(form), enabled);
    refresh();
    return enabled ? "Versions from this listing will be imported on the next sync." : "Version import turned off.";
  });
}

export async function linkRepositoryAppAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const { supabase } = await requireUser("moderator");
    const appId = form.get("app_id");
    await linkRepositoryApp(supabase, id(form), appId ? id(form, "app_id") : null);
    refresh();
    return appId ? "Listing linked to the app." : "Listing unlinked.";
  });
}

export async function setRoleAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const { supabase } = await requireUser("admin");
    const userId = id(form);
    const { role } = parseOrThrow(roleChangeSchema, formToObject(form, { skip: ["id"] }));
    await setUserRole(supabase, userId, role);
    refresh();
    return `Role set to ${role}.`;
  });
}

export async function cancelJobAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const { supabase } = await requireUser("moderator");
    await cancelJob(supabase, id(form));
    refresh();
    return "Job cancelled.";
  });
}

export async function retryJobAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const { supabase } = await requireUser("moderator");
    await retryJob(supabase, id(form));
    refresh();
    return "Job queued again.";
  });
}

export async function rejectArtifactAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const { supabase } = await requireUser("moderator");
    const reason = parseOrThrow(z.string().trim().min(3, "Give a reason").max(2000), form.get("reason"));
    await rejectArtifact(supabase, id(form), reason);
    refresh();
    return "Package rejected.";
  });
}

export async function publishArtifactAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const { supabase } = await requireUser("moderator");
    const input = parseOrThrow(publishSchema, formToObject(form, { skip: ["id"] }));
    await publishArtifact(supabase, id(form), input);
    refresh();
    return "Publishing. The worker copies and verifies the file, then it goes live.";
  });
}

export async function takeDownArtifactAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const { supabase } = await requireUser("moderator");
    const input = parseOrThrow(takedownSchema, formToObject(form, { skip: ["id"] }));
    await takeDownArtifact(supabase, id(form), input);
    refresh();
    return "Package withdrawn. Its file will be purged.";
  });
}

export async function saveCategoryAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const { supabase } = await requireUser("moderator");
    const existing = form.get("id");
    const input = parseOrThrow(categorySchema, formToObject(form, { skip: ["id"] }));
    const row = { ...input, description: input.description ?? null };
    const { error } = existing
      ? await supabase.from("categories").update(row).eq("id", id(form))
      : await supabase.from("categories").insert(row);
    if (error) throw fromPostgresError(error);
    refresh();
    revalidatePath("/categories");
    return existing ? "Category saved." : "Category added.";
  });
}

export async function deleteCategoryAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const { supabase } = await requireUser("admin");
    const { data, error } = await supabase.from("categories").delete().eq("id", id(form)).select("id");
    if (error) throw fromPostgresError(error);
    if (!data?.length) throw fromPostgresError({ code: "42501" });
    refresh();
    revalidatePath("/categories");
    return "Category deleted.";
  });
}
