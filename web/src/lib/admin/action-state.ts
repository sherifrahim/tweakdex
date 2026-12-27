import type { z } from "zod";
import { ApiError } from "@/lib/api/respond";

export type ActionState = { ok: boolean; message: string; at: number } | null;

/** Parses with a schema and turns the first issue into a readable ApiError. */
export function parseOrThrow<T extends z.ZodType>(schema: T, input: unknown): z.infer<T> {
  const result = schema.safeParse(input);
  if (!result.success) {
    const issue = result.error.issues[0];
    const field = issue?.path.join(".");
    throw new ApiError("validation_failed", issue ? `${field ? `${field}: ` : ""}${issue.message}` : "The form is not valid.");
  }
  return result.data;
}

/** Runs a server action body and reports the outcome without leaking unexpected errors. */
export async function runAction(body: () => Promise<string>): Promise<ActionState> {
  try {
    return { ok: true, message: await body(), at: Date.now() };
  } catch (error) {
    if (error instanceof ApiError) return { ok: false, message: error.message, at: Date.now() };
    // Next.js uses thrown errors for redirect() and notFound(). Let those through.
    if (error && typeof error === "object" && "digest" in error) throw error;
    console.error("[admin] action failed", error instanceof Error ? error.message : error);
    return { ok: false, message: "Something went wrong. Nothing was changed.", at: Date.now() };
  }
}
