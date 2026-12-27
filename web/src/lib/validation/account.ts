import { z } from "zod";

export const profileUpdateSchema = z
  .object({
    username: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9_]{3,32}$/, "3 to 32 characters: letters, numbers and underscores")
      .optional(),
    display_name: z.string().trim().min(1).max(64).optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, { message: "Nothing to update" });

export const signInSchema = z
  .object({
    email: z.email().max(254),
    next: z
      .string()
      .regex(/^\/(?!\/)[\w\-/?=&%.]*$/, "Must be a same-site path")
      .max(200)
      .optional(),
  })
  .strict();

/** Only allow redirects to paths on this site. Anything else falls back to "/". */
export function safeNextPath(next: string | null | undefined): string {
  if (!next) return "/";
  if (!/^\/(?!\/)[\w\-/?=&%.]*$/.test(next) || next.includes("\\") || next.length > 200) return "/";
  return next;
}
