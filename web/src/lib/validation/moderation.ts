import { z } from "zod";
import { rightsStatusSchema, slugSchema, uuidSchema } from "./catalogue";

const emptyAsUndefined = (value: unknown) =>
  value === "" || value === null || (typeof value === "string" && value.trim() === "") ? undefined : value;

const text = (max: number) => z.string().trim().max(max);
const optionalText = (max: number) => z.preprocess(emptyAsUndefined, text(max).optional());
const requiredText = (min: number, max: number, label: string) =>
  z.string().trim().min(min, `${label} needs at least ${min} characters`).max(max);

const BLOCKED_HOST = /^(localhost|.*\.localhost|.*\.local|.*\.internal|.*\.home\.arpa)$/i;
const IP_LITERAL = /^(\d{1,3}(\.\d{1,3}){3}|\[[0-9a-f:.]+\])$/i;

/**
 * An https URL that points at a public host name. The worker repeats a stricter check after DNS
 * resolution before it fetches anything, so this is a first filter for people, not the defence.
 */
export const publicHttpsUrl = z
  .string()
  .trim()
  .max(2000)
  .refine((value) => {
    try {
      const url = new URL(value);
      return (
        url.protocol === "https:" &&
        !url.username &&
        !url.password &&
        url.hostname.includes(".") &&
        !BLOCKED_HOST.test(url.hostname) &&
        !IP_LITERAL.test(url.hostname) &&
        (url.port === "" || url.port === "443")
      );
    } catch {
      return false;
    }
  }, "Must be an https:// address on a public host name");

const optionalUrl = z.preprocess(emptyAsUndefined, publicHttpsUrl.optional());

export const bundleIdSchema = z
  .string()
  .trim()
  .max(255)
  .regex(/^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/, "Use reverse-DNS form, for example org.example.app");

export const spdxSchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9.+()\- ]{1,64}$/, "Use an SPDX licence identifier, for example MIT or GPL-3.0-only");

// ---------------------------------------------------------------------------
// Staff decisions
// ---------------------------------------------------------------------------
export const submissionDecisionSchema = z
  .object({
    decision: z.enum(["start_review", "approve", "reject"]),
    notes: optionalText(4000),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.decision === "reject" && (!value.notes || value.notes.length < 3)) {
      ctx.addIssue({ code: "custom", path: ["notes"], message: "Give a reason for the rejection" });
    }
  });

export const rightsDecisionSchema = z
  .object({
    rights_status: rightsStatusSchema,
    evidence: requiredText(3, 4000, "Evidence"),
    license_spdx: z.preprocess(emptyAsUndefined, spdxSchema.optional()),
    source_code_url: optionalUrl,
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.rights_status !== "unverified" && value.evidence.length < 10) {
      ctx.addIssue({ code: "custom", path: ["evidence"], message: "Describe the evidence in at least 10 characters" });
    }
  });

export const listingDecisionSchema = z
  .object({
    moderation_status: z.enum(["pending", "approved", "rejected", "removed"]),
    is_featured: z.boolean().optional(),
    reason: optionalText(4000),
  })
  .strict()
  .superRefine((value, ctx) => {
    if ((value.moderation_status === "rejected" || value.moderation_status === "removed") && !value.reason) {
      ctx.addIssue({ code: "custom", path: ["reason"], message: "Give a reason" });
    }
    if (value.is_featured && value.moderation_status !== "approved") {
      ctx.addIssue({ code: "custom", path: ["is_featured"], message: "Only approved apps can be featured" });
    }
  });

export const reportDecisionSchema = z
  .object({
    status: z.enum(["triaged", "resolved", "dismissed"]),
    notes: optionalText(4000),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.status !== "triaged" && (!value.notes || value.notes.length < 3)) {
      ctx.addIssue({ code: "custom", path: ["notes"], message: "Add resolution notes" });
    }
  });

export const repositoryDecisionSchema = z
  .object({
    status: z.enum(["active", "paused", "rejected"]),
    reason: optionalText(4000),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.status !== "active" && (!value.reason || value.reason.length < 3)) {
      ctx.addIssue({ code: "custom", path: ["reason"], message: "Give a reason" });
    }
  });

export const roleChangeSchema = z.object({ role: z.enum(["user", "moderator", "admin"]) }).strict();

export const categorySchema = z
  .object({
    slug: slugSchema,
    name: requiredText(1, 64, "Name"),
    description: optionalText(500),
    sort_order: z.coerce.number().int().min(-1000).max(10000).default(0),
  })
  .strict();

export const appEditSchema = z
  .object({
    name: requiredText(1, 120, "Name"),
    subtitle: optionalText(160),
    description: optionalText(20000),
    developer_name: optionalText(120),
    homepage_url: optionalUrl,
    source_code_url: optionalUrl,
    icon_url: optionalUrl,
    categories: z.array(slugSchema).max(3).default([]),
  })
  .strict();

export const versionSourceSchema = z.object({ version_source: z.boolean() }).strict();

export const auditQuerySchema = z
  .object({
    before: z.preprocess(emptyAsUndefined, z.coerce.number().int().positive().optional()),
    entity_type: z.preprocess(emptyAsUndefined, z.string().regex(/^[a-z_]{2,64}$/).optional()),
    entity_id: z.preprocess(emptyAsUndefined, uuidSchema.optional()),
    actor_id: z.preprocess(emptyAsUndefined, uuidSchema.optional()),
    limit: z.preprocess(emptyAsUndefined, z.coerce.number().int().min(1).max(100).default(50)),
  })
  .strict();

// ---------------------------------------------------------------------------
// Community input
// ---------------------------------------------------------------------------
export const appSubmissionSchema = z
  .object({
    kind: z.literal("new_app"),
    name: requiredText(1, 120, "Name"),
    bundle_id: bundleIdSchema,
    subtitle: optionalText(160),
    description: optionalText(20000),
    developer_name: optionalText(120),
    homepage_url: optionalUrl,
    source_code_url: optionalUrl,
    license_spdx: z.preprocess(emptyAsUndefined, spdxSchema.optional()),
    categories: z.array(slugSchema).max(3).default([]),
    claimed_rights_status: rightsStatusSchema.default("unverified"),
    rights_evidence: optionalText(4000),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.claimed_rights_status !== "unverified" && (!value.rights_evidence || value.rights_evidence.length < 10)) {
      ctx.addIssue({
        code: "custom",
        path: ["rights_evidence"],
        message: "Explain how redistribution is permitted, with links",
      });
    }
    if (value.claimed_rights_status === "open_source" && (!value.source_code_url || !value.license_spdx)) {
      ctx.addIssue({
        code: "custom",
        path: ["source_code_url"],
        message: "Open-source claims need a source code URL and a licence",
      });
    }
  });

export const repositorySubmissionSchema = z
  .object({
    kind: z.literal("repository"),
    name: requiredText(1, 120, "Name"),
    source_url: publicHttpsUrl,
    description: optionalText(4000),
    homepage_url: optionalUrl,
    notes: optionalText(2000),
  })
  .strict();

export const submissionCreateSchema = z.discriminatedUnion("kind", [appSubmissionSchema, repositorySubmissionSchema]);

export const reportCreateSchema = z
  .object({
    app_id: uuidSchema,
    reason: z.enum(["copyright", "malware", "broken", "misleading", "other"]),
    details: requiredText(10, 4000, "Details"),
  })
  .strict();

export type SubmissionDecision = z.infer<typeof submissionDecisionSchema>;
export type RightsDecision = z.infer<typeof rightsDecisionSchema>;
export type ListingDecision = z.infer<typeof listingDecisionSchema>;
export type ReportDecision = z.infer<typeof reportDecisionSchema>;
export type RepositoryDecision = z.infer<typeof repositoryDecisionSchema>;
export type AppSubmission = z.infer<typeof appSubmissionSchema>;
export type RepositorySubmission = z.infer<typeof repositorySubmissionSchema>;
export type AppEdit = z.infer<typeof appEditSchema>;

/** Reads a form into a plain object: repeated keys become arrays, checkboxes become booleans. */
export function formToObject(
  form: FormData,
  options: { arrays?: readonly string[]; booleans?: readonly string[]; skip?: readonly string[] } = {},
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of options.arrays ?? []) out[key] = [];
  for (const key of options.booleans ?? []) out[key] = false;
  for (const [key, value] of form.entries()) {
    if (typeof value !== "string" || key.startsWith("$") || options.skip?.includes(key)) continue;
    if (options.arrays?.includes(key)) (out[key] as string[]).push(value);
    else if (options.booleans?.includes(key)) out[key] = value === "on" || value === "true";
    else out[key] = value;
  }
  return out;
}
