import { describe, expect, it } from "vitest";
import { buildCsp } from "./csp";

describe("buildCsp", () => {
  it("lets the browser upload straight to package storage", () => {
    const csp = buildCsp({ nonce: "abc", storageEndpoint: "https://acct.r2.cloudflarestorage.com", dev: false });
    expect(csp).toContain("connect-src 'self' https://acct.r2.cloudflarestorage.com");
    expect(buildCsp({ nonce: "abc", storageEndpoint: "not a url", dev: false })).toContain("connect-src 'self';");
  });

  it("locks down production and allows the Supabase origin", () => {
    const csp = buildCsp({ nonce: "abc", supabaseUrl: "https://xyz.supabase.co", dev: false });
    expect(csp).toContain("script-src 'self' 'nonce-abc' 'strict-dynamic'");
    expect(csp).toContain("connect-src 'self' https://xyz.supabase.co wss://xyz.supabase.co");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("worker-src 'self'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).not.toContain("unsafe-eval");
  });
});
