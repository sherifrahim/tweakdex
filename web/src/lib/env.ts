import { z } from "zod";

const publicSchema = z.object({
  NEXT_PUBLIC_SUPABASE_URL: z.url().optional(),
  // New projects issue sb_publishable_... keys. Legacy projects use an anon JWT. Either works here.
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: z
    .string()
    .regex(/^(sb_publishable_[A-Za-z0-9_-]{20,}|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/, "Expected a publishable key or legacy anon key")
    .optional(),
  NEXT_PUBLIC_SUPABASE_ANON_KEY: z.string().min(20).optional(),
  NEXT_PUBLIC_SITE_URL: z.url().default("http://localhost:3000"),
  NEXT_PUBLIC_MEDIA_ORIGIN: z.url().optional(),
  // Web push: the public half of the VAPID key pair (base64url, 65-byte uncompressed P-256 point).
  NEXT_PUBLIC_VAPID_PUBLIC_KEY: z.string().regex(/^[A-Za-z0-9_-]{86,88}$/, "Expected a base64url VAPID public key").optional(),
});

const serverSchema = z.object({
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(20).optional(),
  // Package storage: any S3-compatible API. Cloudflare R2: https://<account id>.r2.cloudflarestorage.com, region "auto".
  S3_ENDPOINT_URL: z.url().optional(),
  S3_REGION: z.string().min(1).default("auto"),
  S3_ACCESS_KEY_ID: z.string().min(1).optional(),
  S3_SECRET_ACCESS_KEY: z.string().min(1).optional(),
  S3_BUCKET_QUARANTINE: z.string().min(1).default("quarantine"),
  S3_BUCKET_ARTIFACTS: z.string().min(1).default("artifacts"),
  // Path-style URLs (https://endpoint/bucket/key). Needed for most emulators; R2 works either way.
  S3_FORCE_PATH_STYLE: z.enum(["true", "false"]).default("true"),
});

const emptyToUndefined = (value: string | undefined) => (value === "" ? undefined : value);

export type PublicEnv = z.infer<typeof publicSchema>;
export type ServerEnv = z.infer<typeof serverSchema>;

export function parsePublicEnv(source: Record<string, string | undefined>): PublicEnv {
  return publicSchema.parse({
    // Listed explicitly so Next.js can inline them into the client bundle.
    NEXT_PUBLIC_SUPABASE_URL: emptyToUndefined(source.NEXT_PUBLIC_SUPABASE_URL),
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: emptyToUndefined(source.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY),
    NEXT_PUBLIC_SUPABASE_ANON_KEY: emptyToUndefined(source.NEXT_PUBLIC_SUPABASE_ANON_KEY),
    NEXT_PUBLIC_SITE_URL: emptyToUndefined(source.NEXT_PUBLIC_SITE_URL),
    NEXT_PUBLIC_MEDIA_ORIGIN: emptyToUndefined(source.NEXT_PUBLIC_MEDIA_ORIGIN),
    NEXT_PUBLIC_VAPID_PUBLIC_KEY: emptyToUndefined(source.NEXT_PUBLIC_VAPID_PUBLIC_KEY),
  });
}

export function parseServerEnv(source: Record<string, string | undefined>): ServerEnv {
  const cleaned: Record<string, string | undefined> = {};
  for (const key of Object.keys(serverSchema.shape)) cleaned[key] = emptyToUndefined(source[key]);
  return serverSchema.parse(cleaned);
}

export const publicEnv: PublicEnv = parsePublicEnv({
  NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  NEXT_PUBLIC_SITE_URL: process.env.NEXT_PUBLIC_SITE_URL,
  NEXT_PUBLIC_MEDIA_ORIGIN: process.env.NEXT_PUBLIC_MEDIA_ORIGIN,
  NEXT_PUBLIC_VAPID_PUBLIC_KEY: process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY,
});

export type SupabasePublicConfig = { url: string; anonKey: string };

/** Returns the Supabase config, or null when the project has not been connected yet. */
export function supabaseConfig(env: PublicEnv = publicEnv): SupabasePublicConfig | null {
  const key = env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!env.NEXT_PUBLIC_SUPABASE_URL || !key) return null;
  return { url: env.NEXT_PUBLIC_SUPABASE_URL, anonKey: key };
}
