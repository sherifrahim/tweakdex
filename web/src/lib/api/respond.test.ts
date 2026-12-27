import { describe, expect, it } from "vitest";
import { ApiError, fromPostgresError, handle } from "./respond";

describe("fromPostgresError", () => {
  it("maps database errors without leaking details", () => {
    expect(fromPostgresError({ code: "42501" }).code).toBe("forbidden");
    expect(fromPostgresError({ code: "23505" }).code).toBe("conflict");
    expect(fromPostgresError({ code: "P0001", hint: "rate_limited" }).code).toBe("rate_limited");
    expect(fromPostgresError({ code: "XX000" }).message).toBe("Something went wrong.");
  });
});

describe("handle", () => {
  it("turns ApiError into the JSON envelope and hides other errors", async () => {
    const known = await handle(async () => {
      throw new ApiError("not_found", "App not found.");
    })();
    expect(known.status).toBe(404);
    expect(await known.json()).toEqual({ error: { code: "not_found", message: "App not found." } });

    const unknown = await handle(async () => {
      throw new Error("relation secret_table does not exist");
    })();
    expect(unknown.status).toBe(500);
    expect(JSON.stringify(await unknown.json())).not.toContain("secret_table");
  });
});
