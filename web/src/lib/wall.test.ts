import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { wallResponse } from "./wall";

const req = (path: string) => new NextRequest(new URL(path, "https://site.example"));

describe("wallResponse", () => {
  it("passes allowed requests through", () => {
    expect(wallResponse(req("/apps"), "pass")).toBeNull();
  });

  it("redirects signed-out page visits to sign-in and keeps the destination", () => {
    const res = wallResponse(req("/apps/utm?tab=versions"), "sign_in")!;
    expect(res.status).toBe(303);
    const location = new URL(res.headers.get("location")!);
    expect(location.pathname).toBe("/sign-in");
    expect(location.searchParams.get("next")).toBe("/apps/utm?tab=versions");
    expect(new URL(wallResponse(req("/"), "sign_in")!.headers.get("location")!).search).toBe("");
  });

  it("sends denied accounts to the denied page", () => {
    const res = wallResponse(req("/library"), "deny")!;
    expect(res.status).toBe(303);
    expect(new URL(res.headers.get("location")!).pathname).toBe("/access-denied");
  });

  it("answers API requests with JSON errors, not redirects", async () => {
    const out = wallResponse(req("/api/v1/apps"), "sign_in")!;
    expect(out.status).toBe(401);
    expect(await out.json()).toEqual({ error: { code: "unauthenticated", message: "Sign in to continue." } });
    const denied = wallResponse(req("/api/v1/me"), "deny")!;
    expect(denied.status).toBe(403);
    expect(denied.headers.get("cache-control")).toBe("no-store");
  });
});
