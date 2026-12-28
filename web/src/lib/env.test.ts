import { describe, expect, it } from "vitest";
import { parsePublicEnv, parseServerEnv, supabaseConfig } from "./env";

describe("env", () => {
  it("treats a missing Supabase project as not configured", () => {
    const env = parsePublicEnv({ NEXT_PUBLIC_SUPABASE_URL: "", NEXT_PUBLIC_SUPABASE_ANON_KEY: "" });
    expect(supabaseConfig(env)).toBeNull();
    expect(env.NEXT_PUBLIC_SITE_URL).toBe("http://localhost:3000");
  });

  it("returns the config when both values are present", () => {
    const env = parsePublicEnv({
      NEXT_PUBLIC_SUPABASE_URL: "https://xyz.supabase.co",
      NEXT_PUBLIC_SUPABASE_ANON_KEY: "x".repeat(40),
    });
    expect(supabaseConfig(env)).toEqual({ url: "https://xyz.supabase.co", anonKey: "x".repeat(40) });
  });

  it("prefers the publishable key and validates its format", () => {
    const env = parsePublicEnv({
      NEXT_PUBLIC_SUPABASE_URL: "https://xyz.supabase.co",
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_" + "a".repeat(30),
      NEXT_PUBLIC_SUPABASE_ANON_KEY: "x".repeat(40),
    });
    expect(supabaseConfig(env)?.anonKey).toBe("sb_publishable_" + "a".repeat(30));
    expect(() => parsePublicEnv({ NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_secret_" + "a".repeat(30) })).toThrow();
  });

  it("rejects malformed values instead of silently using them", () => {
    expect(() => parsePublicEnv({ NEXT_PUBLIC_SUPABASE_URL: "not a url" })).toThrow();
    expect(parseServerEnv({}).S3_BUCKET_ARTIFACTS).toBe("artifacts");
  });
});
