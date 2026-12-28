import { z } from "zod";
import { uuidSchema } from "./catalogue";

export const MAX_PACKAGE_BYTES = 4 * 1024 ** 3;

export const uploadRequestSchema = z
  .object({
    submission_id: uuidSchema,
    sha256: z.string().trim().toLowerCase().regex(/^[0-9a-f]{64}$/, "Expected a SHA-256 hex digest"),
    size_bytes: z.number().int().min(1).max(MAX_PACKAGE_BYTES),
  })
  .strict();

export const publishSchema = z
  .object({
    app_version_id: uuidSchema,
    rights_status: z.enum(["open_source", "authorized_modified"]),
    notes: z.string().trim().max(4000).optional(),
  })
  .strict();

export const takedownSchema = z
  .object({
    reason: z.string().trim().min(5).max(4000),
    report_id: uuidSchema.optional(),
  })
  .strict();

export type UploadRequest = z.infer<typeof uploadRequestSchema>;
export type PublishInput = z.infer<typeof publishSchema>;
export type TakedownInput = z.infer<typeof takedownSchema>;
