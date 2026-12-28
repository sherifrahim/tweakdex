import { describe, expect, it } from "vitest";
import { assertSameOrigin, readJson } from "./guard";

const req = (headers: Record<string, string>, body?: string) =>
  new Request("https://site.example/api/v1/me", { method: "POST", headers, body });

describe("assertSameOrigin", () => {
  it("accepts same-origin and rejects cross-site or missing Origin", () => {
    expect(() => assertSameOrigin(req({ origin: "https://site.example", host: "site.example" }))).not.toThrow();
    expect(() => assertSameOrigin(req({ origin: "https://evil.example", host: "site.example" }))).toThrow();
    expect(() => assertSameOrigin(req({ host: "site.example" }))).toThrow();
    expect(() => assertSameOrigin(req({ origin: "null", host: "site.example" }))).toThrow();
  });

  it("lets bearer-token requests from the companion app through, but not a malformed token", () => {
    const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ4In0.c2ln";
    expect(() => assertSameOrigin(req({ authorization: `Bearer ${jwt}`, host: "site.example" }))).not.toThrow();
    expect(() => assertSameOrigin(req({ authorization: "Bearer nope", host: "site.example" }))).toThrow();
  });
});

describe("readJson", () => {
  it("requires JSON content type, valid JSON and a size cap", async () => {
    await expect(readJson(req({ "content-type": "text/plain" }, "{}"))).rejects.toThrow();
    await expect(readJson(req({ "content-type": "application/json" }, "{bad"))).rejects.toThrow();
    await expect(readJson(req({ "content-type": "application/json" }, JSON.stringify({ a: "x".repeat(100) })), 10)).rejects.toThrow();
    await expect(readJson(req({ "content-type": "application/json" }, '{"a":1}'))).resolves.toEqual({ a: 1 });
  });
});
