import { createHash } from "node:crypto";
import { CopyObjectCommand, CreateBucketCommand } from "@aws-sdk/client-s3";
import { describe, expect, it } from "vitest";
import { parseServerEnv } from "@/lib/env";
import { createS3Client, hexToBase64, presignDownload, presignUpload, quarantineObjectSize, storageConfig } from "./s3";

const env = parseServerEnv({
  S3_ENDPOINT_URL: "https://account.r2.example",
  S3_ACCESS_KEY_ID: "AKIDEXAMPLE",
  S3_SECRET_ACCESS_KEY: "secret-example-key",
});

describe("storage config", () => {
  it("is null until endpoint and keys are set", () => {
    expect(storageConfig(parseServerEnv({}))).toBeNull();
    expect(storageConfig(parseServerEnv({ S3_ENDPOINT_URL: "https://x.example" }))).toBeNull();
    expect(storageConfig(env)?.buckets).toEqual({ quarantine: "quarantine", artifacts: "artifacts" });
  });
});

describe("presigned URLs", () => {
  const config = storageConfig(env)!;
  const client = createS3Client(config);
  const sha = "a".repeat(64);

  it("signs the exact size and checksum of an upload and expires in 15 minutes", async () => {
    const upload = await presignUpload(client, config, { key: "uploads/u/x.ipa", sha256Hex: sha, sizeBytes: 1234 });
    const url = new URL(upload.url);
    expect(url.pathname).toBe("/quarantine/uploads/u/x.ipa");
    expect(url.searchParams.get("X-Amz-Expires")).toBe("900");
    const signed = url.searchParams.get("X-Amz-SignedHeaders")?.split(";") ?? [];
    expect(signed).toEqual(expect.arrayContaining(["content-length", "content-type", "host", "x-amz-checksum-sha256"]));
    // The checksum must travel as a signed header, not as a query value anyone could drop.
    expect(url.searchParams.has("x-amz-checksum-sha256")).toBe(false);
    expect(upload.headers).toEqual({
      "Content-Type": "application/octet-stream",
      "Content-Length": "1234",
      "x-amz-checksum-sha256": hexToBase64(sha),
    });
    expect(upload.url).not.toContain("secret-example-key");
  });

  it("downloads expire in five minutes and save under a safe file name", async () => {
    const url = new URL(await presignDownload(client, config, { key: "packages/aa/x.ipa", fileName: 'evil"\r\nname.ipa' }));
    expect(url.pathname).toBe("/artifacts/packages/aa/x.ipa");
    expect(url.searchParams.get("X-Amz-Expires")).toBe("300");
    expect(url.searchParams.get("response-content-disposition")).toBe('attachment; filename="evil___name.ipa"');
  });

  it("refuses a malformed hash", () => {
    expect(() => hexToBase64("XYZ")).toThrow();
    expect(hexToBase64("00".repeat(32))).toBe(Buffer.alloc(32).toString("base64"));
  });
});

// Against a real S3-compatible emulator (moto in CI). Set TWEAKDEX_TEST_S3 to its endpoint to run.
const emulator = process.env.TWEAKDEX_TEST_S3;
describe.skipIf(!emulator)("presigned URLs against an S3 emulator", () => {
  it("accepts exactly the declared file, then serves it for five minutes", async () => {
    const suffix = Math.random().toString(36).slice(2, 10);
    const config = storageConfig(
      parseServerEnv({
        S3_ENDPOINT_URL: emulator,
        S3_REGION: "us-east-1",
        S3_ACCESS_KEY_ID: "test-access-key",
        S3_SECRET_ACCESS_KEY: "test-secret-key",
        S3_BUCKET_QUARANTINE: `quarantine-${suffix}`,
        S3_BUCKET_ARTIFACTS: `artifacts-${suffix}`,
      }),
    )!;
    const client = createS3Client(config);
    await client.send(new CreateBucketCommand({ Bucket: config.buckets.quarantine }));
    await client.send(new CreateBucketCommand({ Bucket: config.buckets.artifacts }));

    const body = Buffer.from("PK synthetic package for tests");
    const sha = createHash("sha256").update(body).digest("hex");
    const upload = await presignUpload(client, config, { key: "uploads/u/a.ipa", sha256Hex: sha, sizeBytes: body.length });

    // Real S3 and R2 refuse a body whose SHA-256 differs from the signed checksum header. moto does not check
    // checksums, so this part runs only against an emulator that does (set TWEAKDEX_TEST_S3_CHECKSUMS=1, e.g. MinIO).
    // Either way the worker re-hashes every upload before inspection and rejects a mismatch.
    if (process.env.TWEAKDEX_TEST_S3_CHECKSUMS === "1") {
      const forged = Buffer.from("PK forged package of same len!");
      expect(forged.length).toBe(body.length);
      const bad = await fetch(upload.url, { method: "PUT", headers: upload.headers, body: forged });
      expect(bad.ok).toBe(false);
      expect(await quarantineObjectSize(client, config, "uploads/u/a.ipa")).toBeNull();
    }

    const good = await fetch(upload.url, { method: "PUT", headers: upload.headers, body });
    expect(good.ok).toBe(true);
    expect(await quarantineObjectSize(client, config, "uploads/u/a.ipa")).toBe(body.length);

    // Downloads come from the artifacts bucket only: the quarantine key is not there.
    const missing = await fetch(await presignDownload(client, config, { key: "uploads/u/a.ipa", fileName: "a.ipa" }));
    expect([403, 404]).toContain(missing.status);

    // Once a package is in the artifacts bucket, the presigned GET serves it as an attachment.
    await client.send(new CopyObjectCommand({
      Bucket: config.buckets.artifacts, Key: `packages/${sha.slice(0, 2)}/${sha}.ipa`,
      CopySource: `${config.buckets.quarantine}/uploads/u/a.ipa`,
    }));
    const served = await fetch(await presignDownload(client, config, { key: `packages/${sha.slice(0, 2)}/${sha}.ipa`, fileName: "notes-1.0.ipa" }));
    expect(served.status).toBe(200);
    expect(served.headers.get("content-disposition")).toBe('attachment; filename="notes-1.0.ipa"');
    expect(createHash("sha256").update(Buffer.from(await served.arrayBuffer())).digest("hex")).toBe(sha);
  });
});
