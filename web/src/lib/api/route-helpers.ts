import "server-only";
import type { z } from "zod";
import { uuidSchema } from "@/lib/validation/catalogue";
import { ApiError } from "./respond";

export type IdContext = { params: Promise<{ id: string }> };

export async function idParam(context: IdContext, label = "Item"): Promise<string> {
  const parsed = uuidSchema.safeParse((await context.params).id);
  if (!parsed.success) throw new ApiError("not_found", `${label} not found.`);
  return parsed.data;
}

export function parseBody<T extends z.ZodType>(schema: T, body: unknown): z.infer<T> {
  const result = schema.safeParse(body);
  if (!result.success) {
    throw new ApiError(
      "validation_failed",
      "The request is not valid.",
      result.error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message })),
    );
  }
  return result.data;
}

export const noStore = { headers: { "Cache-Control": "private, no-store" } } as const;
