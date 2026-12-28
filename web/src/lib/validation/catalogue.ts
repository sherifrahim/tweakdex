import { z } from "zod";

export const rightsStatusSchema = z.enum(["open_source", "authorized_modified", "unverified"]);
export const slugSchema = z.string().trim().toLowerCase().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/).max(120);
export const uuidSchema = z.uuid();

/** Opaque keyset cursor: base64url of `${rank}:${id}`. */
export const cursorSchema = z
  .string()
  .max(200)
  .transform((value, ctx) => {
    try {
      const decoded = Buffer.from(value, "base64url").toString("utf8");
      const sep = decoded.lastIndexOf(":");
      const rank = Number(decoded.slice(0, sep));
      const id = uuidSchema.parse(decoded.slice(sep + 1));
      if (sep < 1 || !Number.isFinite(rank)) throw new Error("bad cursor");
      return { rank, id };
    } catch {
      ctx.addIssue({ code: "custom", message: "Invalid cursor" });
      return z.NEVER;
    }
  });

export function encodeCursor(rank: number, id: string): string {
  return Buffer.from(`${rank}:${id}`, "utf8").toString("base64url");
}

const emptyAsUndefined = (value: unknown) => (value === "" || value === null ? undefined : value);

export const catalogueQuerySchema = z
  .object({
    q: z.preprocess(emptyAsUndefined, z.string().trim().min(1).max(100).optional()),
    category: z.preprocess(emptyAsUndefined, slugSchema.optional()),
    rights: z.preprocess(emptyAsUndefined, rightsStatusSchema.optional()),
    cursor: z.preprocess(emptyAsUndefined, cursorSchema.optional()),
    limit: z.preprocess(emptyAsUndefined, z.coerce.number().int().min(1).max(50).default(24)),
  })
  .strict();

export type CatalogueQuery = z.infer<typeof catalogueQuerySchema>;

/** Opaque version-history cursor: base64url of `${iso timestamp}|${id}` of the last version on the page. */
export const versionCursorSchema = z
  .string()
  .max(200)
  .transform((value, ctx) => {
    try {
      const decoded = Buffer.from(value, "base64url").toString("utf8");
      const sep = decoded.lastIndexOf("|");
      if (sep < 1) throw new Error("bad cursor");
      const at = decoded.slice(0, sep);
      if (!z.iso.datetime({ offset: true }).safeParse(at).success) throw new Error("bad cursor");
      return { at, id: uuidSchema.parse(decoded.slice(sep + 1)) };
    } catch {
      ctx.addIssue({ code: "custom", message: "Invalid cursor" });
      return z.NEVER;
    }
  });

export function encodeVersionCursor(at: string, id: string): string {
  return Buffer.from(`${at}|${id}`, "utf8").toString("base64url");
}

export const versionsQuerySchema = z
  .object({
    cursor: z.preprocess(emptyAsUndefined, versionCursorSchema.optional()),
    limit: z.preprocess(emptyAsUndefined, z.coerce.number().int().min(1).max(50).default(20)),
  })
  .strict();

export type VersionsQuery = z.infer<typeof versionsQuerySchema>;

/** Turns URLSearchParams (or Next.js searchParams) into a plain object, keeping the first value per key. */
export function firstValues(
  input: URLSearchParams | Record<string, string | string[] | undefined>,
): Record<string, string> {
  const out: Record<string, string> = {};
  if (input instanceof URLSearchParams) {
    for (const [key, value] of input) if (!(key in out)) out[key] = value;
    return out;
  }
  for (const [key, value] of Object.entries(input)) {
    const first = Array.isArray(value) ? value[0] : value;
    if (first !== undefined) out[key] = first;
  }
  return out;
}
