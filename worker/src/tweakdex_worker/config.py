"""Worker settings from environment variables. Secrets are never logged."""

from __future__ import annotations

import os
import socket
from dataclasses import dataclass, field


@dataclass(frozen=True)
class Settings:
    database_url: str = field(repr=False)
    worker_id: str
    poll_seconds: float = 5.0
    job_timeout_minutes: int = 15
    schedule_every_seconds: int = 60
    storage_backend: str = "none"  # none | local (tests and development) | s3 (Cloudflare R2 or any S3 API)
    local_storage_root: str | None = None
    s3_endpoint_url: str | None = None
    s3_region: str = "auto"
    s3_access_key_id: str | None = None
    s3_secret_access_key: str | None = field(default=None, repr=False)
    s3_bucket_quarantine: str = "quarantine"
    s3_bucket_artifacts: str = "artifacts"
    virustotal_api_key: str | None = field(default=None, repr=False)
    clamav_host: str | None = None
    clamav_port: int = 3310
    # Email digests (milestone 8). Off until SMTP_HOST and SMTP_FROM are set.
    smtp_host: str | None = None
    smtp_port: int = 587
    smtp_username: str | None = None
    smtp_password: str | None = field(default=None, repr=False)
    smtp_from: str | None = None
    site_url: str = "http://localhost:3000"
    # Web push (milestone 8). Off until both are set. The public half goes to the web app as
    # NEXT_PUBLIC_VAPID_PUBLIC_KEY.
    vapid_private_key: str | None = field(default=None, repr=False)
    vapid_subject: str | None = None

    @staticmethod
    def from_env(env: dict[str, str] | None = None) -> Settings:
        e = os.environ if env is None else env
        url = e.get("DATABASE_URL", "")
        if not url:
            raise SystemExit("DATABASE_URL is not set. See worker/.env.example.")
        return Settings(
            database_url=url,
            worker_id=e.get("WORKER_ID") or f"{socket.gethostname()}-{os.getpid()}",
            poll_seconds=float(e.get("WORKER_POLL_SECONDS", "5")),
            job_timeout_minutes=int(e.get("WORKER_JOB_TIMEOUT_MINUTES", "15")),
            schedule_every_seconds=int(e.get("WORKER_SCHEDULE_SECONDS", "60")),
            storage_backend=e.get("STORAGE_BACKEND", "none"),
            local_storage_root=e.get("LOCAL_STORAGE_ROOT") or None,
            s3_endpoint_url=e.get("S3_ENDPOINT_URL") or None,
            s3_region=e.get("S3_REGION") or "auto",
            s3_access_key_id=e.get("S3_ACCESS_KEY_ID") or None,
            s3_secret_access_key=e.get("S3_SECRET_ACCESS_KEY") or None,
            s3_bucket_quarantine=e.get("S3_BUCKET_QUARANTINE") or "quarantine",
            s3_bucket_artifacts=e.get("S3_BUCKET_ARTIFACTS") or "artifacts",
            virustotal_api_key=e.get("VIRUSTOTAL_API_KEY") or None,
            clamav_host=e.get("CLAMAV_HOST") or None,
            clamav_port=int(e.get("CLAMAV_PORT", "3310")),
            smtp_host=e.get("SMTP_HOST") or None,
            smtp_port=int(e.get("SMTP_PORT") or "587"),
            smtp_username=e.get("SMTP_USERNAME") or None,
            smtp_password=e.get("SMTP_PASSWORD") or None,
            smtp_from=e.get("SMTP_FROM") or None,
            site_url=(e.get("TWEAKDEX_SITE_URL") or "http://localhost:3000").rstrip("/"),
            vapid_private_key=e.get("VAPID_PRIVATE_KEY") or None,
            vapid_subject=e.get("VAPID_SUBJECT") or None,
        )
