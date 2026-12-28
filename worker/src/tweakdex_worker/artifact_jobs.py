"""Artifact jobs: static inspection, malware scanning and purging stored binaries.

Package files are only ever read as data. Nothing here loads, maps or runs code from a package.
Uploads arrive through the web API into the quarantine bucket. After a clean scan and a staff decision,
promote_artifact copies the file into the artifacts bucket, verifies the copy and asks the database to
publish it; the distribution gate in the database has the last word. Tests use local storage or an S3
emulator.
"""

from __future__ import annotations

import hashlib
import re
import tempfile
from pathlib import Path
from typing import Any

import psycopg
import psycopg.errors
from psycopg.types.json import Jsonb

from .config import Settings
from .errors import InspectionError, JobError, NotConfigured
from .ipa import inspect_ipa
from .jobs import Job
from .policy import evaluate
from .scanners import Scanner, configured_scanners
from .storage import Storage, storage_from_settings

MAX_PACKAGE_BYTES = 4 * 1024**3
TEAM_ID = re.compile(r"^[A-Z0-9]{10}$")


def _artifact(conn: psycopg.Connection, artifact_id: Any) -> dict[str, Any] | None:
    with conn.cursor() as cur:
        cur.execute(
            "select id, sha256, size_bytes, status::text as status, storage_bucket, storage_key, app_version_id "
            "from public.artifacts where id = %s",
            (artifact_id,),
        )
        row = cur.fetchone()
    conn.commit()
    return row


def _set_status(conn: psycopg.Connection, artifact_id: Any, status: str, inspection: dict[str, Any] | None = None) -> None:
    with conn.cursor() as cur:
        if inspection is None:
            cur.execute("update public.artifacts set status = %s where id = %s", (status, artifact_id))
        else:
            cur.execute("update public.artifacts set status = %s, inspection = %s, inspected_at = now() where id = %s",
                        (status, Jsonb(inspection), artifact_id))
    conn.commit()


def _copy_and_hash(storage: Storage, bucket: str, key: str, target: Path, limit: int) -> tuple[str, int]:
    digest = hashlib.sha256()
    total = 0
    with storage.open(bucket, key) as source, target.open("wb") as out:
        while chunk := source.read(1024 * 1024):
            total += len(chunk)
            if total > limit:
                raise JobError("package_too_large", "the stored file is larger than declared")
            digest.update(chunk)
            out.write(chunk)
    return digest.hexdigest(), total


def inspect_artifact(conn: psycopg.Connection, job: Job, settings: Settings, *, storage: Storage | None = None) -> dict[str, Any]:
    art = _artifact(conn, job.artifact_id)
    if not art:
        return {"skipped": "artifact not found"}
    if art["status"] not in ("quarantined", "inspecting"):
        return {"skipped": f"artifact is {art['status']}"}
    if not art["storage_key"]:
        raise JobError("storage_missing", "the artifact has no stored file to inspect")
    storage = storage or storage_from_settings(settings)

    expected_bundle_id = None
    if art["app_version_id"]:
        with conn.cursor() as cur:
            cur.execute("select a.bundle_id from public.app_versions v join public.apps a on a.id = v.app_id where v.id = %s",
                        (art["app_version_id"],))
            row = cur.fetchone()
        conn.commit()
        expected_bundle_id = row["bundle_id"] if row else None

    _set_status(conn, art["id"], "inspecting")
    with tempfile.TemporaryDirectory(prefix="tweakdex-inspect-") as tmp:
        path = Path(tmp) / "package.ipa"
        digest, size = _copy_and_hash(storage, art["storage_bucket"], art["storage_key"], path,
                                      min(art["size_bytes"], MAX_PACKAGE_BYTES))
        if digest != art["sha256"] or size != art["size_bytes"]:
            # The declared hash is the identity of the artifact. A mismatch means the file is not what was claimed.
            _set_status(conn, art["id"], "rejected", {"error": {"code": "hash_mismatch",
                        "message": "the stored file does not match its declared SHA-256 and size"}})
            return {"rejected": "hash_mismatch"}
        try:
            inspection = inspect_ipa(str(path))
        except InspectionError as exc:
            _set_status(conn, art["id"], "rejected", {"error": {"code": exc.code, "message": exc.message},
                                                      "sha256_verified": True})
            return {"rejected": exc.code}

    policy = evaluate(inspection, expected_bundle_id)
    details = inspection.to_dict()
    entitlements = details.pop("entitlements")
    provisioning = details.pop("provisioning")
    details["policy"] = {"blocked": policy.blocked, "review": policy.review}
    details["sha256_verified"] = True
    status = "rejected" if policy.blocked else "scanning"
    with conn.cursor() as cur:
        cur.execute(
            """update public.artifacts set
                 status = %s, bundle_id = %s, version = %s, build = %s, min_os_version = %s, team_id = %s,
                 signing_identity = %s, is_encrypted = %s, entitlements = %s, provisioning = %s,
                 inspection = %s, inspected_at = now()
               where id = %s""",
            (
                status,
                inspection.bundle_id[:255],
                (inspection.version or "")[:64] or None,
                (inspection.build or "")[:64] or None,
                (inspection.min_os_version or "")[:16] or None,
                inspection.team_id if inspection.team_id and TEAM_ID.fullmatch(inspection.team_id) else None,
                (inspection.signing_identity or "")[:255] or None,
                inspection.is_encrypted,
                Jsonb(entitlements) if entitlements is not None else None,
                Jsonb(provisioning) if provisioning is not None else None,
                Jsonb(details),
                art["id"],
            ),
        )
        if status == "scanning":
            cur.execute(
                "insert into public.ingestion_jobs (type, artifact_id, priority) values ('artifact_scan', %s, 1) "
                "on conflict do nothing",
                (art["id"],),
            )
    conn.commit()
    return {"status": status, "bundle_id": inspection.bundle_id, "blocked": len(policy.blocked), "review": len(policy.review)}


def scan_artifact(
    conn: psycopg.Connection,
    job: Job,
    settings: Settings,
    *,
    scanners: list[Scanner] | None = None,
    storage: Storage | None = None,
) -> dict[str, Any]:
    art = _artifact(conn, job.artifact_id)
    if not art:
        return {"skipped": "artifact not found"}
    if art["status"] != "scanning":
        return {"skipped": f"artifact is {art['status']}"}
    scanners = configured_scanners(settings) if scanners is None else scanners
    if not scanners:
        raise NotConfigured("no_scanner", "no malware scanner is configured (ClamAV or VirusTotal); the package stays unscanned")

    results = []
    for scanner in scanners:
        if scanner.engine == "clamav":
            store = storage or storage_from_settings(settings)
            with store.open(art["storage_bucket"], art["storage_key"]) as stream:
                result = scanner.scan(stream, art["sha256"])
        else:
            result = scanner.scan(_NoStream(), art["sha256"])
        results.append(result)
        with conn.cursor() as cur:
            cur.execute(
                """insert into public.security_scans (artifact_id, engine, engine_version, verdict, detections, report, scanned_at)
                   values (%s, %s, %s, %s, %s, %s, now())""",
                (art["id"], result.engine, result.engine_version, result.verdict, result.detections, Jsonb(result.report)),
            )
        conn.commit()

    verdicts = [r.verdict for r in results]
    if "malicious" in verdicts:
        status = "flagged"  # the security_scans trigger has already flagged it; keep it explicit
    elif "suspicious" in verdicts:
        status = "flagged"
    elif all(v == "clean" for v in verdicts):
        status = "ready"  # ready for a staff decision; publishing arrives with milestone 7
    else:
        raise JobError("scan_incomplete", "a scanner could not give a verdict; the scan will be retried", transient=True)
    _set_status(conn, art["id"], status)
    return {"status": status, "verdicts": verdicts}


class _NoStream:
    """Hash-only scanners never read the file."""

    def read(self, *_: object) -> bytes:
        raise JobError("scanner_misuse", "this scanner must not read package contents")


def purge_artifact(conn: psycopg.Connection, job: Job, settings: Settings, *, storage: Storage | None = None) -> dict[str, Any]:
    with conn.cursor() as cur:
        cur.execute("select id, status::text as status, storage_bucket, storage_key from public.artifacts where id = %s",
                    (job.artifact_id,))
        art = cur.fetchone()
    conn.commit()
    if not art:
        return {"skipped": "artifact not found"}
    if not art["storage_key"]:
        return {"skipped": "nothing stored"}
    storage = storage or storage_from_settings(settings)
    storage.delete(art["storage_bucket"], art["storage_key"])
    with conn.cursor() as cur:
        # A purged published package is withdrawn: nothing is left to distribute.
        cur.execute(
            """update public.artifacts set storage_bucket = null, storage_key = null, purged_at = now(),
                 status = case when status = 'published' then 'withdrawn'::public.artifact_status else status end
               where id = %s""",
            (art["id"],),
        )
    conn.commit()
    return {"purged": True, "reason": job.payload.get("reason")}


def _hash_object(storage: Storage, bucket: str, key: str, limit: int) -> tuple[str, int]:
    digest = hashlib.sha256()
    total = 0
    with storage.open(bucket, key) as source:
        while chunk := source.read(1024 * 1024):
            total += len(chunk)
            if total > limit:
                break
            digest.update(chunk)
    return digest.hexdigest(), total


def artifact_storage_key(sha256: str) -> str:
    """Published packages are stored by content hash, so a key never names an app or a user."""
    return f"packages/{sha256[:2]}/{sha256}.ipa"


def promote_artifact(conn: psycopg.Connection, job: Job, settings: Settings, *, storage: Storage | None = None) -> dict[str, Any]:
    art = _artifact(conn, job.artifact_id)
    if not art:
        return {"skipped": "artifact not found"}
    if art["status"] == "published":
        return {"skipped": "already published"}
    if art["status"] != "ready" or art["storage_bucket"] != "quarantine" or not art["storage_key"]:
        raise JobError("not_promotable", f"the package is {art['status']} and cannot be promoted")
    storage = storage or storage_from_settings(settings)
    target = artifact_storage_key(art["sha256"])

    storage.copy("quarantine", art["storage_key"], "artifacts", target)
    digest, size = _hash_object(storage, "artifacts", target, art["size_bytes"])
    if digest != art["sha256"] or size != art["size_bytes"]:
        storage.delete("artifacts", target)
        raise JobError("promotion_mismatch", "the copy in the artifacts bucket does not match the package hash")

    try:
        with conn.cursor() as cur:
            cur.execute("select status::text as status from public.complete_promotion(%s, %s)", (art["id"], target))
            published = cur.fetchone()
        conn.commit()
    except psycopg.Error as exc:
        conn.rollback()
        storage.delete("artifacts", target)
        diag = getattr(exc, "diag", None)
        authored = diag is not None and diag.message_hint == "tweakdex"
        message = (diag.message_primary or "")[:300] if authored else "the database refused to publish the package"
        raise JobError("gate_refused", message) from exc

    # Published: the quarantine copy is no longer needed.
    storage.delete("quarantine", art["storage_key"])
    return {"status": published["status"] if published else "published", "storage_key": target}
