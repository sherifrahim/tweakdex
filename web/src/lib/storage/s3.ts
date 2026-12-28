import "server-only";
import { HeadObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { serverEnv } from "@/lib/env.server";
import type { ServerEnv } from "@/lib/env";

/**
 * Presigned access to the private package buckets. The web server never streams package bytes: the
 * browser or app uploads straight to quarantine with a presigned PUT, and downloads use a presigned GET
 * that expires after five minutes. Buckets stay private; nothing here makes an object public.
 */

export const UPLOAD_URL_SECONDS = 15 * 60;
export const DOWNLOAD_URL_SECONDS = 5 * 60;

export type StorageConfig = {
  endpoint: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  buckets: { quarantine: string; artifacts: string };
  forcePathStyle: boolean;
};

export function storageConfig(env: ServerEnv = serverEnv()): StorageConfig | null {
  if (!env.S3_ENDPOINT_URL || !env.S3_ACCESS_KEY_ID || !env.S3_SECRET_ACCESS_KEY) return null;
  return {
    endpoint: env.S3_ENDPOINT_URL,
    region: env.S3_REGION,
    accessKeyId: env.S3_ACCESS_KEY_ID,
    secretAccessKey: env.S3_SECRET_ACCESS_KEY,
    buckets: { quarantine: env.S3_BUCKET_QUARANTINE, artifacts: env.S3_BUCKET_ARTIFACTS },
    forcePathStyle: env.S3_FORCE_PATH_STYLE === "true",
  };
}

export function createS3Client(config: StorageConfig): S3Client {
  return new S3Client({
    endpoint: config.endpoint,
    region: config.region,
    forcePathStyle: config.forcePathStyle,
    credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
    // Only the checksums we set ourselves. Automatic extra checksums break presigned URLs on R2.
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
  });
}

export function hexToBase64(hex: string): string {
  if (!/^[0-9a-f]{64}$/.test(hex)) throw new Error("expected a SHA-256 hex digest");
  return Buffer.from(hex, "hex").toString("base64");
}

export type PresignedUpload = { url: string; method: "PUT"; headers: Record<string, string>; expiresInSeconds: number };

/**
 * A PUT that only accepts exactly the declared file: the signature covers Content-Length and the
 * SHA-256 checksum header, and S3 (and R2) reject a body whose SHA-256 differs from that header.
 */
export async function presignUpload(
  client: S3Client,
  config: StorageConfig,
  input: { key: string; sha256Hex: string; sizeBytes: number },
): Promise<PresignedUpload> {
  const checksum = hexToBase64(input.sha256Hex);
  const command = new PutObjectCommand({
    Bucket: config.buckets.quarantine,
    Key: input.key,
    ContentLength: input.sizeBytes,
    ChecksumSHA256: checksum,
    ContentType: "application/octet-stream",
  });
  const url = await getSignedUrl(client, command, {
    expiresIn: UPLOAD_URL_SECONDS,
    unhoistableHeaders: new Set(["x-amz-checksum-sha256"]),
    signableHeaders: new Set(["content-type", "content-length"]),
  });
  return {
    url,
    method: "PUT",
    headers: {
      "Content-Type": "application/octet-stream",
      "Content-Length": String(input.sizeBytes),
      "x-amz-checksum-sha256": checksum,
    },
    expiresInSeconds: UPLOAD_URL_SECONDS,
  };
}

/** Size of an object in quarantine, or null when it is not there. */
export async function quarantineObjectSize(client: S3Client, config: StorageConfig, key: string): Promise<number | null> {
  try {
    const head = await client.send(new HeadObjectCommand({ Bucket: config.buckets.quarantine, Key: key }));
    return head.ContentLength ?? null;
  } catch (error) {
    const status = (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
    if (status === 404) return null;
    throw error;
  }
}

/** A five-minute GET for a published package, saved under a readable file name. */
export async function presignDownload(
  client: S3Client,
  config: StorageConfig,
  input: { key: string; fileName: string },
): Promise<string> {
  const safeName = input.fileName.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 120) || "package.ipa";
  const command = new GetObjectCommand({
    Bucket: config.buckets.artifacts,
    Key: input.key,
    ResponseContentDisposition: `attachment; filename="${safeName}"`,
    ResponseContentType: "application/octet-stream",
  });
  return getSignedUrl(client, command, { expiresIn: DOWNLOAD_URL_SECONDS });
}
