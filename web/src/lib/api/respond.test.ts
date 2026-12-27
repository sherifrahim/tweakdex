import { describe, expect, it } from "vitest";
import { ApiError, fromPostgresError, handle } from "./respond";

describe("fromPostgresError", () => {
  it("maps database errors without leaking details", () => {
    expect(fromPostgresError({ code: "42501" }).code).toBe("forbidden");
    expect(fromPostgresError({ code: "23505" }).code).toBe("conflict");
    expect(fromPostgresError({ code: "P0001", hint: "rate_limited" }).code).toBe("rate_limited");
    expect(fromPostgresError({ code: "XX000" }).message).toBe("Something went wrong.");
  });

  it("passes through messages authored by our SQL functions only", () => {
    const authored = fromPostgresError({ code: "55000", hint: "tweakdex", message: "report is already resolved" });
    expect(authored.code).toBe("conflict");
    expect(authored.message).toBe("Report is already resolved.");
    expect(fromPostgresError({ code: "22023", hint: "tweakdex", message: "A reason is required" }).code).toBe(
      "validation_failed",
    );
    const foreign = fromPostgresError({ code: "22023", message: "relation internal_x has a problem" });
    expect(foreign.message).toBe("The request is not valid.");
    expect(fromPostgresError({ code: "P0002", hint: "tweakdex", message: "app not found" }).code).toBe("not_found");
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
