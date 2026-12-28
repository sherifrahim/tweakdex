import { createHash, randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { Sha256, sha256Blob } from "./sha256";

const node = (data: Uint8Array) => createHash("sha256").update(data).digest("hex");

describe("Sha256", () => {
  it("matches known vectors", () => {
    expect(new Sha256().hex()).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    expect(new Sha256().update(new TextEncoder().encode("abc")).hex()).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });

  it("matches Node for every length around block boundaries and any chunking", () => {
    for (const length of [1, 55, 56, 63, 64, 65, 119, 120, 127, 128, 1000, 4097]) {
      const data = randomBytes(length);
      expect(new Sha256().update(data).hex()).toBe(node(data));
      const split = new Sha256();
      for (let i = 0; i < length; i += 7) split.update(data.subarray(i, i + 7));
      expect(split.hex()).toBe(node(data));
    }
  });

  it("hashes a Blob in slices", async () => {
    const data = randomBytes(20_000);
    const seen: number[] = [];
    expect(await sha256Blob(new Blob([data]), (f) => seen.push(f))).toBe(node(data));
    expect(seen.at(-1)).toBe(1);
  });
});
