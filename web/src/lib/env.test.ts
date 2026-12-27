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

  it("rejects malformed values instead of silently using them", () => {
    expect(() => parsePublicEnv({ NEXT_PUBLIC_SUPABASE_URL: "not a url" })).toThrow();
    expect(parseServerEnv({}).R2_BUCKET_ARTIFACTS).toBe("artifacts");
  });
});
