"""Artifact inspection, scanning and purging against a real Postgres, running as ios_worker.

Packages are synthetic builds from tests/builders.py held in local test storage. No real IPA is used.
"""

from __future__ import annotations

import hashlib
import io
import uuid

import pytest

from builders import ipa as build_ipa
from builders import thin_macho
from tweakdex_worker.artifact_jobs import inspect_artifact, purge_artifact, scan_artifact
from tweakdex_worker.config import Settings
from tweakdex_worker.errors import JobError, NotConfigured
from tweakdex_worker.jobs import Job
from tweakdex_worker.scanners import ScanResult
from tweakdex_worker.storage import LocalStorage

pytestmark = pytest.mark.usefixtures("database")


def ipa(**kwargs) -> bytes:
    """A synthetic package with a unique resource, because artifacts are unique by SHA-256."""
    extra = dict(kwargs.pop("extra", {}) or {})
    extra["Payload/Example.app/nonce.txt"] = uuid.uuid4().bytes
    return build_ipa(extra=extra, **kwargs)
SETTINGS = Settings(database_url="unused", worker_id="test")


@pytest.fixture
def storage(tmp_path):
    (tmp_path / "quarantine").mkdir()
    (tmp_path / "artifacts").mkdir()
    return LocalStorage(tmp_path)


def stored_artifact(admin_conn, storage, data: bytes, *, declared_sha=None, declared_size=None, version_id=None):
    artifact_id = uuid.uuid4()
    key = f"uploads/{artifact_id}.ipa"
    path = storage.root / "quarantine" / key
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    admin_conn.execute(
        """insert into public.artifacts (id, app_version_id, sha256, size_bytes, origin, status, storage_bucket, storage_key)
           values (%s, %s, %s, %s, 'upload', 'quarantined', 'quarantine', %s)""",
        (artifact_id, version_id, declared_sha or hashlib.sha256(data).hexdigest(), declared_size or len(data), key),
    )
    return artifact_id


def job(kind, artifact_id, **payload):
    return Job(id=uuid.uuid4(), type=kind, repository_id=None, artifact_id=artifact_id, payload=payload,
               attempts=1, max_attempts=5)


def row(admin_conn, artifact_id):
    return admin_conn.execute("select * from public.artifacts where id = %s", (artifact_id,)).fetchone()


class Fixed:
    def __init__(self, engine, verdict):
        self.engine, self.verdict, self.seen = engine, verdict, None

    def scan(self, stream, sha256):
        self.seen = stream.read() if self.engine == "clamav" else sha256
        return ScanResult(self.engine, self.verdict, 1 if self.verdict != "clean" else 0, "test-1")


def test_inspection_records_metadata_and_queues_a_scan(admin_conn, worker_conn, storage):
    artifact_id = stored_artifact(admin_conn, storage, ipa(), version_id="00000000-0000-0000-0000-0000000000c1")
    result = inspect_artifact(worker_conn, job("artifact_inspect", artifact_id), SETTINGS, storage=storage)
    assert result["status"] == "scanning"
    art = row(admin_conn, artifact_id)
    assert (art["bundle_id"], art["version"], art["build"], art["team_id"]) == ("org.example.app", "1.4.2", "142", "ABCDE12345")
    assert art["is_encrypted"] is False and art["inspected_at"] is not None
    assert art["inspection"]["sha256_verified"] is True
    # The version belongs to org.openlabs.notes, so the mismatch goes to review.
    assert any("bundle_mismatch" in r for r in art["inspection"]["policy"]["review"])
    queued = admin_conn.execute("select count(*) as n from public.ingestion_jobs where type = 'artifact_scan' "
                                "and artifact_id = %s and status = 'queued'", (artifact_id,)).fetchone()
    assert queued["n"] == 1


def test_hash_mismatch_rejects_without_inspecting(admin_conn, worker_conn, storage):
    artifact_id = stored_artifact(admin_conn, storage, ipa(), declared_sha="f" * 64)
    assert inspect_artifact(worker_conn, job("artifact_inspect", artifact_id), SETTINGS, storage=storage) == {"rejected": "hash_mismatch"}
    art = row(admin_conn, artifact_id)
    assert art["status"] == "rejected" and art["bundle_id"] is None


def test_encrypted_packages_are_rejected(admin_conn, worker_conn, storage):
    artifact_id = stored_artifact(admin_conn, storage, ipa(executable=thin_macho(cryptid=1)))
    assert inspect_artifact(worker_conn, job("artifact_inspect", artifact_id), SETTINGS, storage=storage)["status"] == "rejected"
    art = row(admin_conn, artifact_id)
    assert art["is_encrypted"] is True and art["inspection"]["policy"]["blocked"]


def test_malformed_packages_are_rejected_with_a_code(admin_conn, worker_conn, storage):
    artifact_id = stored_artifact(admin_conn, storage, b"PK\x03\x04 definitely not a zip")
    assert inspect_artifact(worker_conn, job("artifact_inspect", artifact_id), SETTINGS, storage=storage) == {"rejected": "not_zip"}


def test_inspection_needs_storage_configuration(admin_conn, worker_conn, storage):
    artifact_id = stored_artifact(admin_conn, storage, ipa())
    with pytest.raises(NotConfigured):
        inspect_artifact(worker_conn, job("artifact_inspect", artifact_id), SETTINGS)


def scanning(admin_conn, worker_conn, storage):
    artifact_id = stored_artifact(admin_conn, storage, ipa())
    inspect_artifact(worker_conn, job("artifact_inspect", artifact_id), SETTINGS, storage=storage)
    return artifact_id


def test_clean_scans_make_a_package_ready_not_published(admin_conn, worker_conn, storage):
    artifact_id = scanning(admin_conn, worker_conn, storage)
    clam, vt = Fixed("clamav", "clean"), Fixed("virustotal", "clean")
    result = scan_artifact(worker_conn, job("artifact_scan", artifact_id), SETTINGS, scanners=[clam, vt], storage=storage)
    assert result == {"status": "ready", "verdicts": ["clean", "clean"]}
    assert clam.seen.startswith(b"PK") and vt.seen == row(admin_conn, artifact_id)["sha256"]
    assert row(admin_conn, artifact_id)["status"] == "ready"
    scans = admin_conn.execute("select engine, verdict from public.security_scans where artifact_id = %s order by engine",
                               (artifact_id,)).fetchall()
    assert [(s["engine"], s["verdict"]) for s in scans] == [("clamav", "clean"), ("virustotal", "clean")]


@pytest.mark.parametrize("verdict", ["malicious", "suspicious"])
def test_bad_verdicts_flag_the_package(admin_conn, worker_conn, storage, verdict):
    artifact_id = scanning(admin_conn, worker_conn, storage)
    scan_artifact(worker_conn, job("artifact_scan", artifact_id), SETTINGS,
                  scanners=[Fixed("clamav", "clean"), Fixed("virustotal", verdict)], storage=storage)
    assert row(admin_conn, artifact_id)["status"] == "flagged"


def test_scanner_errors_retry_and_missing_scanners_fail_clearly(admin_conn, worker_conn, storage):
    artifact_id = scanning(admin_conn, worker_conn, storage)
    with pytest.raises(JobError) as info:
        scan_artifact(worker_conn, job("artifact_scan", artifact_id), SETTINGS, scanners=[Fixed("virustotal", "error")])
    assert info.value.transient and row(admin_conn, artifact_id)["status"] == "scanning"
    with pytest.raises(NotConfigured) as info:
        scan_artifact(worker_conn, job("artifact_scan", artifact_id), SETTINGS)
    assert info.value.code == "no_scanner" and not info.value.transient


def test_purge_removes_the_file_and_withdraws_published_packages(admin_conn, worker_conn, storage):
    artifact_id = stored_artifact(admin_conn, storage, ipa())
    path = storage.root / "quarantine" / f"uploads/{artifact_id}.ipa"
    assert path.exists()
    result = purge_artifact(worker_conn, job("artifact_purge", artifact_id, reason="rights_unverified"), SETTINGS, storage=storage)
    assert result == {"purged": True, "reason": "rights_unverified"}
    art = row(admin_conn, artifact_id)
    assert not path.exists() and art["storage_key"] is None and art["purged_at"] is not None

    # The fixture's published open-source package (d1) loses its file and is withdrawn.
    published = "00000000-0000-0000-0000-0000000000d1"
    (storage.root / "artifacts" / "artifacts/aa").mkdir(parents=True)
    (storage.root / "artifacts" / "artifacts/aa/d1.ipa").write_bytes(b"x")
    purge_artifact(worker_conn, job("artifact_purge", published), SETTINGS, storage=storage)
    art = row(admin_conn, published)
    assert art["status"] == "withdrawn" and art["storage_key"] is None


def test_storage_keys_cannot_escape(storage):
    with pytest.raises(JobError):
        storage.open("quarantine", "../../etc/passwd")
    with pytest.raises(JobError):
        storage.open("elsewhere", "x")
