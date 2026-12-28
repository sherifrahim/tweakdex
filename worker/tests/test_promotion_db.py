"""Promotion from quarantine to the artifacts bucket, against a real Postgres running as ios_worker.

Covers both storage backends: local files and an S3 emulator. Packages are synthetic (tests/builders.py).
"""

from __future__ import annotations

import hashlib
import uuid

import pytest

from builders import ipa as build_ipa
from s3emulator import s3_endpoint, s3_settings  # noqa: F401 - pytest fixtures
from tweakdex_worker import jobs
from tweakdex_worker.artifact_jobs import artifact_storage_key, inspect_artifact, promote_artifact, scan_artifact
from tweakdex_worker.config import Settings
from tweakdex_worker.errors import JobError
from tweakdex_worker.jobs import Job
from tweakdex_worker.runner import HANDLERS
from tweakdex_worker.scanners import ScanResult
from tweakdex_worker.storage import LocalStorage, S3Storage

pytestmark = pytest.mark.usefixtures("database")
SETTINGS = Settings(database_url="unused", worker_id="test")


class Clean:
    engine = "virustotal"

    def scan(self, stream, sha256):
        return ScanResult("virustotal", "clean", 0, "test-1")


def job(kind, artifact_id, **payload):
    return Job(id=uuid.uuid4(), type=kind, repository_id=None, artifact_id=artifact_id, payload=payload,
               attempts=1, max_attempts=5)


def row(admin_conn, artifact_id):
    return admin_conn.execute("select * from public.artifacts where id = %s", (artifact_id,)).fetchone()


@pytest.fixture
def local_storage(tmp_path):
    (tmp_path / "quarantine").mkdir()
    (tmp_path / "artifacts").mkdir()
    return LocalStorage(tmp_path)


def verified_app(admin_conn, bundle_id: str) -> uuid.UUID:
    """An approved open-source app with verified rights and one version, for the synthetic package's bundle ID."""
    app_id, version_id = uuid.uuid4(), uuid.uuid4()
    admin_conn.execute(
        """insert into public.apps (id, slug, name, bundle_id, source_code_url, license_spdx, rights_status,
             rights_verified_at, rights_verified_by, moderation_status)
           values (%s, %s, 'Example', %s, 'https://github.com/example/app', 'MIT', 'open_source', now(),
             '00000000-0000-0000-0000-0000000000a2', 'approved')""",
        (app_id, f"example-{app_id.hex[:8]}", bundle_id),
    )
    admin_conn.execute("insert into public.app_versions (id, app_id, version, build) values (%s, %s, '1.4.2', '142')",
                       (version_id, app_id))
    return version_id


def ready_package(admin_conn, worker_conn, storage, put):
    """Upload, inspect and scan a synthetic package, then record the staff decision the way publish_artifact does."""
    bundle_id = f"org.example.promo{uuid.uuid4().hex[:6]}"
    data = build_ipa(info={"CFBundleIdentifier": bundle_id}, extra={"Payload/Example.app/nonce.txt": uuid.uuid4().bytes})
    artifact_id = uuid.uuid4()
    key = f"uploads/00000000-0000-0000-0000-0000000000a3/{artifact_id}.ipa"
    put(key, data)
    sha = hashlib.sha256(data).hexdigest()
    admin_conn.execute(
        """insert into public.artifacts (id, sha256, size_bytes, origin, uploaded_by, status, storage_bucket, storage_key,
             upload_expires_at, upload_completed_at)
           values (%s, %s, %s, 'upload', '00000000-0000-0000-0000-0000000000a3', 'quarantined', 'quarantine', %s,
             now() + interval '15 minutes', now())""",
        (artifact_id, sha, len(data), key),
    )
    assert inspect_artifact(worker_conn, job("artifact_inspect", artifact_id), SETTINGS, storage=storage)["status"] == "scanning"
    assert scan_artifact(worker_conn, job("artifact_scan", artifact_id), SETTINGS, scanners=[Clean()], storage=storage)["status"] == "ready"
    version_id = verified_app(admin_conn, bundle_id)
    admin_conn.execute("update public.artifacts set app_version_id = %s, rights_status = 'open_source' where id = %s",
                       (version_id, artifact_id))
    return artifact_id, key, sha, data


def local_put(storage):
    def put(key, data):
        path = storage.root / "quarantine" / key
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
    return put


def test_promotion_publishes_and_moves_the_file(admin_conn, worker_conn, local_storage):
    artifact_id, key, sha, data = ready_package(admin_conn, worker_conn, local_storage, local_put(local_storage))
    result = promote_artifact(worker_conn, job("artifact_promote", artifact_id), SETTINGS, storage=local_storage)
    target = artifact_storage_key(sha)
    assert result == {"status": "published", "storage_key": target}
    art = row(admin_conn, artifact_id)
    assert (art["status"], art["storage_bucket"], art["storage_key"]) == ("published", "artifacts", target)
    assert art["published_at"] is not None
    assert (local_storage.root / "artifacts" / target).read_bytes() == data
    assert not (local_storage.root / "quarantine" / key).exists()
    assert admin_conn.execute("select public.artifact_is_distributable(%s) as ok", (artifact_id,)).fetchone()["ok"]
    # Running the job again is harmless.
    assert promote_artifact(worker_conn, job("artifact_promote", artifact_id), SETTINGS, storage=local_storage) == {
        "skipped": "already published"}


def test_gate_refusal_leaves_nothing_in_the_artifacts_bucket(admin_conn, worker_conn, local_storage):
    artifact_id, key, sha, _ = ready_package(admin_conn, worker_conn, local_storage, local_put(local_storage))
    # A takedown or a rights change between the staff decision and promotion wins.
    admin_conn.execute(
        """update public.apps set rights_verified_at = null, rights_verified_by = null
           where id = (select app_id from public.app_versions v join public.artifacts a on a.app_version_id = v.id where a.id = %s)""",
        (artifact_id,),
    )
    with pytest.raises(JobError) as info:
        promote_artifact(worker_conn, job("artifact_promote", artifact_id), SETTINGS, storage=local_storage)
    assert info.value.code == "gate_refused" and "rights" in info.value.message and not info.value.transient
    assert not (local_storage.root / "artifacts" / artifact_storage_key(sha)).exists()
    assert (local_storage.root / "quarantine" / key).exists()
    assert row(admin_conn, artifact_id)["status"] == "ready"


def test_a_changed_file_is_not_promoted(admin_conn, worker_conn, local_storage):
    artifact_id, key, sha, _ = ready_package(admin_conn, worker_conn, local_storage, local_put(local_storage))
    (local_storage.root / "quarantine" / key).write_bytes(b"PK swapped after the scan")
    with pytest.raises(JobError) as info:
        promote_artifact(worker_conn, job("artifact_promote", artifact_id), SETTINGS, storage=local_storage)
    assert info.value.code == "promotion_mismatch"
    assert not (local_storage.root / "artifacts" / artifact_storage_key(sha)).exists()
    assert row(admin_conn, artifact_id)["status"] == "ready"


def test_only_ready_packages_are_promoted(admin_conn, worker_conn, local_storage):
    with pytest.raises(JobError) as info:
        promote_artifact(worker_conn, job("artifact_promote", "00000000-0000-0000-0000-0000000000d4"), SETTINGS,
                         storage=local_storage)
    assert info.value.code == "not_promotable"
    assert promote_artifact(worker_conn, job("artifact_promote", uuid.uuid4()), SETTINGS, storage=local_storage) == {
        "skipped": "artifact not found"}


def test_promotion_through_s3(admin_conn, worker_conn, s3_settings):
    store = S3Storage(s3_settings)
    raw = s3_settings.__dict__["_client"]

    def put(key, data):
        raw.put_object(Bucket=s3_settings.s3_bucket_quarantine, Key=key, Body=data)

    artifact_id, key, sha, data = ready_package(admin_conn, worker_conn, store, put)
    result = promote_artifact(worker_conn, job("artifact_promote", artifact_id), SETTINGS, storage=store)
    assert result["status"] == "published"
    body = raw.get_object(Bucket=s3_settings.s3_bucket_artifacts, Key=artifact_storage_key(sha))["Body"].read()
    assert hashlib.sha256(body).hexdigest() == sha and body == data
    assert store.size("quarantine", key) is None


def test_worker_runs_the_maintenance_sweep(worker_conn):
    assert jobs.enqueue_distribution_maintenance(worker_conn) >= 0


def test_runner_knows_promotion():
    assert "artifact_promote" in HANDLERS
