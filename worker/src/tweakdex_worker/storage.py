"""Where quarantined and published package files live.

Two logical buckets: "quarantine" (uploads waiting for inspection, scanning and a staff decision) and
"artifacts" (published packages). LocalStorage is for development and tests. S3Storage talks to any
S3-compatible API: Cloudflare R2 in production, a local emulator (moto) in tests.
"""

from __future__ import annotations

import os
from pathlib import Path
from typing import Any, BinaryIO, Protocol

from .config import Settings
from .errors import JobError, NotConfigured

BUCKETS = ("quarantine", "artifacts")


class Storage(Protocol):
    def open(self, bucket: str, key: str) -> BinaryIO: ...
    def delete(self, bucket: str, key: str) -> None: ...
    def copy(self, src_bucket: str, src_key: str, dst_bucket: str, dst_key: str) -> None: ...
    def size(self, bucket: str, key: str) -> int | None: ...


def _check_key(key: str) -> None:
    if not key or len(key) > 512 or key.startswith("/") or ".." in key.split("/") or "\\" in key:
        raise JobError("storage_key", "invalid storage key")


class LocalStorage:
    """Files under one root directory, one subdirectory per bucket. Keys can never escape the root."""

    def __init__(self, root: str | os.PathLike[str]) -> None:
        self.root = Path(root).resolve()

    def _path(self, bucket: str, key: str) -> Path:
        if bucket not in BUCKETS:
            raise JobError("storage_bucket", f"unknown bucket {bucket!r}")
        path = (self.root / bucket / key).resolve()
        if self.root / bucket not in path.parents:
            raise JobError("storage_key", "storage key escapes its bucket")
        return path

    def open(self, bucket: str, key: str) -> BinaryIO:
        try:
            return self._path(bucket, key).open("rb")
        except FileNotFoundError as exc:
            raise JobError("storage_missing", "the package file is not in storage") from exc

    def delete(self, bucket: str, key: str) -> None:
        self._path(bucket, key).unlink(missing_ok=True)

    def copy(self, src_bucket: str, src_key: str, dst_bucket: str, dst_key: str) -> None:
        dst = self._path(dst_bucket, dst_key)
        dst.parent.mkdir(parents=True, exist_ok=True)
        with self.open(src_bucket, src_key) as source, dst.open("wb") as out:
            while chunk := source.read(1024 * 1024):
                out.write(chunk)

    def size(self, bucket: str, key: str) -> int | None:
        path = self._path(bucket, key)
        return path.stat().st_size if path.exists() else None


class S3Storage:
    """An S3-compatible object store. Buckets are private; nothing here makes an object public."""

    def __init__(self, settings: Settings, client: Any | None = None) -> None:
        if client is None:
            if not (settings.s3_endpoint_url and settings.s3_access_key_id and settings.s3_secret_access_key):
                raise NotConfigured(
                    "storage_not_configured",
                    "S3_ENDPOINT_URL, S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY are required for STORAGE_BACKEND=s3",
                )
            import boto3
            from botocore.config import Config

            client = boto3.client(
                "s3",
                endpoint_url=settings.s3_endpoint_url,
                region_name=settings.s3_region,
                aws_access_key_id=settings.s3_access_key_id,
                aws_secret_access_key=settings.s3_secret_access_key,
                config=Config(
                    signature_version="s3v4",
                    retries={"max_attempts": 5, "mode": "standard"},
                    # R2 rejects the default extra checksums on some calls; send them only when required.
                    request_checksum_calculation="when_required",
                    response_checksum_validation="when_required",
                ),
            )
        self.client = client
        self.names = {"quarantine": settings.s3_bucket_quarantine, "artifacts": settings.s3_bucket_artifacts}

    def _bucket(self, bucket: str) -> str:
        if bucket not in self.names:
            raise JobError("storage_bucket", f"unknown bucket {bucket!r}")
        return self.names[bucket]

    def open(self, bucket: str, key: str) -> BinaryIO:
        _check_key(key)
        from botocore.exceptions import ClientError

        try:
            return self.client.get_object(Bucket=self._bucket(bucket), Key=key)["Body"]
        except ClientError as exc:
            if exc.response.get("Error", {}).get("Code") in ("NoSuchKey", "404"):
                raise JobError("storage_missing", "the package file is not in storage") from exc
            raise JobError("storage_error", "object storage refused the read", transient=True) from exc

    def delete(self, bucket: str, key: str) -> None:
        _check_key(key)
        self.client.delete_object(Bucket=self._bucket(bucket), Key=key)

    def copy(self, src_bucket: str, src_key: str, dst_bucket: str, dst_key: str) -> None:
        _check_key(src_key)
        _check_key(dst_key)
        from botocore.exceptions import ClientError

        try:
            # Managed copy: server-side, multipart for large objects.
            self.client.copy(
                {"Bucket": self._bucket(src_bucket), "Key": src_key}, self._bucket(dst_bucket), dst_key,
                ExtraArgs={"ContentType": "application/octet-stream", "MetadataDirective": "REPLACE"},
            )
        except ClientError as exc:
            code = exc.response.get("Error", {}).get("Code")
            if code in ("NoSuchKey", "404"):
                raise JobError("storage_missing", "the package file is not in storage") from exc
            raise JobError("storage_error", "object storage refused the copy", transient=True) from exc

    def size(self, bucket: str, key: str) -> int | None:
        _check_key(key)
        from botocore.exceptions import ClientError

        try:
            return int(self.client.head_object(Bucket=self._bucket(bucket), Key=key)["ContentLength"])
        except ClientError as exc:
            if exc.response.get("Error", {}).get("Code") in ("NoSuchKey", "404", "NotFound"):
                return None
            raise JobError("storage_error", "object storage refused the lookup", transient=True) from exc


def storage_from_settings(settings: Settings) -> Storage:
    if settings.storage_backend == "local":
        if not settings.local_storage_root:
            raise NotConfigured("storage_not_configured", "LOCAL_STORAGE_ROOT is not set")
        return LocalStorage(settings.local_storage_root)
    if settings.storage_backend in ("s3", "r2"):
        return S3Storage(settings)
    raise NotConfigured("storage_not_configured", "no package storage is configured for this worker")
