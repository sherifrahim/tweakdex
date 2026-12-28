"""The job queue in public.ingestion_jobs: claim with SKIP LOCKED, retry with backoff, recover stale locks."""

from __future__ import annotations

import random
from dataclasses import dataclass
from typing import Any
from uuid import UUID

import psycopg
from psycopg.types.json import Jsonb

from .errors import JobError

CLAIM_SQL = """
update public.ingestion_jobs j
set status = 'running', locked_at = now(), locked_by = %(worker)s, attempts = j.attempts + 1
where j.id = (
  select id from public.ingestion_jobs
  where status = 'queued' and run_after <= now() and (%(types)s::public.job_type[] is null or type = any(%(types)s::public.job_type[]))
  order by priority desc, run_after
  for update skip locked
  limit 1
)
returning j.id, j.type::text as type, j.repository_id, j.artifact_id, j.payload, j.attempts, j.max_attempts
"""


@dataclass
class Job:
    id: UUID
    type: str
    repository_id: UUID | None
    artifact_id: UUID | None
    payload: dict[str, Any]
    attempts: int
    max_attempts: int

    @property
    def last_attempt(self) -> bool:
        return self.attempts >= self.max_attempts


def claim(conn: psycopg.Connection, worker_id: str, types: list[str] | None = None) -> Job | None:
    with conn.cursor() as cur:
        cur.execute(CLAIM_SQL, {"worker": worker_id[:128], "types": types})
        row = cur.fetchone()
    conn.commit()
    return Job(**row) if row else None


def succeed(conn: psycopg.Connection, job: Job, result: dict[str, Any] | None = None) -> None:
    with conn.cursor() as cur:
        cur.execute(
            """update public.ingestion_jobs
               set status = 'succeeded', finished_at = now(), locked_at = null, last_error = null,
                   payload = payload || jsonb_build_object('result', %s::jsonb)
               where id = %s and status = 'running'""",
            (Jsonb(result or {}), job.id),
        )
    conn.commit()


def backoff_seconds(attempts: int, *, base: int = 30, cap: int = 3600, jitter: float = 0.2) -> int:
    delay = min(base * 2 ** max(attempts - 1, 0), cap)
    return int(delay * (1 + random.uniform(-jitter, jitter))) if jitter else delay


def fail(conn: psycopg.Connection, job: Job, error: JobError | Exception) -> str:
    """Records a failure. Transient errors are retried with exponential backoff until max_attempts."""
    conn.rollback()
    transient = isinstance(error, JobError) and error.transient
    message = (str(error) if isinstance(error, JobError) else f"internal: {type(error).__name__}")[:4000]
    with conn.cursor() as cur:
        if transient and not job.last_attempt:
            cur.execute(
                """update public.ingestion_jobs
                   set status = 'queued', locked_at = null, locked_by = null, last_error = %s,
                       run_after = now() + make_interval(secs => %s)
                   where id = %s""",
                (message, backoff_seconds(job.attempts), job.id),
            )
            outcome = "retry"
        else:
            cur.execute(
                """update public.ingestion_jobs
                   set status = 'failed', locked_at = null, finished_at = now(), last_error = %s
                   where id = %s""",
                (message, job.id),
            )
            outcome = "failed"
    conn.commit()
    return outcome


def requeue_stale(conn: psycopg.Connection, timeout_minutes: int = 15) -> int:
    """Jobs left running by a crashed worker go back to the queue, or fail when out of attempts."""
    with conn.cursor() as cur:
        cur.execute(
            """update public.ingestion_jobs
               set status = case when attempts >= max_attempts then 'failed'::public.job_status else 'queued' end,
                   finished_at = case when attempts >= max_attempts then now() else null end,
                   locked_at = null, locked_by = null,
                   last_error = 'worker_lost: the worker stopped before finishing this job'
               where status = 'running' and locked_at < now() - make_interval(mins => %s)""",
            (timeout_minutes,),
        )
        count = cur.rowcount
    conn.commit()
    return count


def enqueue_due_syncs(conn: psycopg.Connection, limit: int = 100) -> int:
    """Queues a sync for each active or failing repository whose interval has passed.

    The interval doubles with each consecutive failure (up to 64x, capped at 7 days), so a broken
    source is retried less and less often instead of being hammered.
    """
    with conn.cursor() as cur:
        cur.execute(
            """insert into public.ingestion_jobs (type, repository_id, payload)
               select 'repository_sync', r.id, '{"scheduled": true}'::jsonb
               from public.repositories r
               where r.status in ('active', 'failing')
                 and coalesce(greatest(r.last_synced_at, r.last_attempt_at), '-infinity'::timestamptz)
                     + make_interval(mins => least(r.sync_interval_minutes * power(2, least(r.consecutive_failures, 6))::int, 10080))
                     <= now()
                 and not exists (
                   select 1 from public.ingestion_jobs j
                   where j.type = 'repository_sync' and j.repository_id = r.id and j.status in ('queued', 'running'))
               order by coalesce(greatest(r.last_synced_at, r.last_attempt_at), '-infinity'::timestamptz)
               limit %s
               on conflict do nothing""",
            (limit,),
        )
        count = cur.rowcount
    conn.commit()
    return count


def enqueue_distribution_maintenance(conn: psycopg.Connection) -> int:
    """Queues purges for binaries that must not stay in storage (abandoned, rejected, withdrawn, never verified)."""
    with conn.cursor() as cur:
        cur.execute("select public.enqueue_distribution_maintenance() as n")
        row = cur.fetchone()
    conn.commit()
    if row is None:
        return 0
    return int(row["n"] if isinstance(row, dict) else row[0])
