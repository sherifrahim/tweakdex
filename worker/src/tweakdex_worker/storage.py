"""Where quarantined and published package files live.

Only a local backend exists today, for development and tests. The Cloudflare R2 backend belongs to
secure distribution (milestone 7) and needs credentials that have not been supplied, so it is a
clearly labelled stub that refuses to run.
"""

from __future__ import annotations

import os
from pathlib import Path
from typing import BinaryIO, Protocol

from .config import Settings
from .errors import JobError, NotConfigured


class Storage(Protocol):
    def open(self, bucket: str, key: str) -> BinaryIO: ...
    def delete(self, bucket: str, key: str) -> None: ...


class LocalStorage:
    """Files under one root directory, one subdirectory per bucket. Keys can never escape the root."""

    def __init__(self, root: str | os.PathLike[str]) -> None:
        self.root = Path(root).resolve()

    def _path(self, bucket: str, key: str) -> Path:
        if bucket not in ("quarantine", "artifacts"):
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


class R2Storage:  # STUB: milestone 7
    def __init__(self, *_: object) -> None:
        raise NotConfigured(
            "r2_not_configured",
            "Cloudflare R2 storage is part of secure distribution (milestone 7) and has no credentials yet",
        )


def storage_from_settings(settings: Settings) -> Storage:
    if settings.storage_backend == "local":
        if not settings.local_storage_root:
            raise NotConfigured("storage_not_configured", "LOCAL_STORAGE_ROOT is not set")
        return LocalStorage(settings.local_storage_root)
    if settings.storage_backend == "r2":
        return R2Storage(settings)
    raise NotConfigured("storage_not_configured", "no package storage is configured for this worker")
