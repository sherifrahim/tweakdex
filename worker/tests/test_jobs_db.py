"""Job queue behaviour against a real Postgres: SKIP LOCKED claims, backoff, stale lock recovery."""

from __future__ import annotations

import uuid

import psycopg
import pytest
from psycopg.rows import dict_row

from tweakdex_worker import jobs
from tweakdex_worker.config import Settings
from tweakdex_worker.errors import FetchError, SourceError
from tweakdex_worker.runner import run_once

pytestmark = pytest.mark.usefixtures("database")


def artifact(admin_conn) -> uuid.UUID:
    artifact_id = uuid.uuid4()
    admin_conn.execute(
        "insert into public.artifacts (id, sha256, size_bytes, origin, status) values (%s, %s, 10, 'upload', 'quarantined')",
        (artifact_id, uuid.uuid4().hex + uuid.uuid4().hex),
    )
    return artifact_id


def enqueue(admin_conn, artifact_id, max_attempts=5) -> uuid.UUID:
    row = admin_conn.execute(
        "insert into public.ingestion_jobs (type, artifact_id, max_attempts, priority) "
        "values ('artifact_scan', %s, %s, 9) returning id", (artifact_id, max_attempts)).fetchone()
    return row["id"]


def test_two_workers_never_claim_the_same_job(admin_conn, database):
    first_id = enqueue(admin_conn, artifact(admin_conn))
    second_id = enqueue(admin_conn, artifact(admin_conn))
    with psycopg.connect(database["worker"], row_factory=dict_row) as a, psycopg.connect(database["worker"], row_factory=dict_row) as b:
        a.autocommit = False
        cur = a.cursor()
        # Hold a row lock on the first job, as a worker mid-claim would.
        cur.execute("select id from public.ingestion_jobs where id = %s for update", (first_id,))
        claimed = jobs.claim(b, "worker-b", ["artifact_scan"])
        assert claimed is not None and claimed.id != first_id
        a.rollback()
        jobs.fail(b, claimed, SourceError("x", "cleanup"))
    admin_conn.execute("update public.ingestion_jobs set status = 'cancelled' where id in (%s, %s) and status = 'queued'",
                       (first_id, second_id))


def test_transient_failures_retry_with_backoff_then_fail(admin_conn, worker_conn):
    job_id = enqueue(admin_conn, artifact(admin_conn), max_attempts=2)
    job = jobs.claim(worker_conn, "w", ["artifact_scan"])
    assert job.id == job_id and job.attempts == 1
    assert jobs.fail(worker_conn, job, FetchError("timeout", "slow", transient=True)) == "retry"
    row = admin_conn.execute("select status, run_after > now() as later, locked_at, last_error from public.ingestion_jobs "
                             "where id = %s", (job_id,)).fetchone()
    assert row["status"] == "queued" and row["later"] and row["locked_at"] is None and "timeout" in row["last_error"]

    admin_conn.execute("update public.ingestion_jobs set run_after = now() where id = %s", (job_id,))
    job = jobs.claim(worker_conn, "w", ["artifact_scan"])
    assert job.attempts == 2 and job.last_attempt
    assert jobs.fail(worker_conn, job, FetchError("timeout", "slow", transient=True)) == "failed"
    assert admin_conn.execute("select status from public.ingestion_jobs where id = %s", (job_id,)).fetchone()["status"] == "failed"


def test_permanent_failures_do_not_retry(admin_conn, worker_conn):
    job_id = enqueue(admin_conn, artifact(admin_conn))
    job = jobs.claim(worker_conn, "w", ["artifact_scan"])
    assert job.id == job_id
    assert jobs.fail(worker_conn, job, SourceError("not_json", "bad")) == "failed"


def test_crashing_handler_releases_the_job(admin_conn, worker_conn):
    job_id = enqueue(admin_conn, artifact(admin_conn))

    def crash(conn, job, settings):
        raise RuntimeError("secret detail that must not be stored")

    outcome = run_once(worker_conn, Settings(database_url="x", worker_id="w"), {"artifact_scan": crash})
    assert outcome == "failed"
    row = admin_conn.execute("select status, last_error from public.ingestion_jobs where id = %s", (job_id,)).fetchone()
    assert row["status"] == "failed" and row["last_error"] == "internal: RuntimeError"


def test_stale_running_jobs_are_recovered(admin_conn, worker_conn):
    job_id = enqueue(admin_conn, artifact(admin_conn))
    job = jobs.claim(worker_conn, "crashed-worker", ["artifact_scan"])
    assert job.id == job_id
    admin_conn.execute("update public.ingestion_jobs set locked_at = now() - interval '1 hour' where id = %s", (job_id,))
    assert jobs.requeue_stale(worker_conn, timeout_minutes=15) >= 1
    row = admin_conn.execute("select status, locked_by, last_error from public.ingestion_jobs where id = %s", (job_id,)).fetchone()
    assert row["status"] == "queued" and row["locked_by"] is None and row["last_error"].startswith("worker_lost")
    admin_conn.execute("update public.ingestion_jobs set status = 'cancelled' where id = %s", (job_id,))


def test_backoff_grows_and_caps():
    assert [jobs.backoff_seconds(n, jitter=0) for n in (1, 2, 3, 8, 20)] == [30, 60, 120, 3600, 3600]


def test_worker_cannot_publish_or_read_secrets(admin_conn, worker_conn):
    artifact_id = artifact(admin_conn)
    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        worker_conn.execute("update public.artifacts set status = 'published' where id = %s", (artifact_id,))
    worker_conn.rollback()
    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        worker_conn.execute("select * from public.profiles")
    worker_conn.rollback()
