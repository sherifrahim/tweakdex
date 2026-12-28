"""The worker loop: recover stale jobs, schedule due syncs, claim one job at a time and run it."""

from __future__ import annotations

import logging
import signal
import time
from collections.abc import Callable
from typing import Any

import psycopg

from . import jobs
from .config import Settings
from .db import connect
from .errors import JobError, NotConfigured
from .jobs import Job

log = logging.getLogger("tweakdex.worker")

Handler = Callable[[psycopg.Connection, Job, Settings], dict[str, Any]]


def _sync(conn: psycopg.Connection, job: Job, settings: Settings) -> dict[str, Any]:
    from .sync import sync_repository

    return sync_repository(conn, job)


def _artifact_handler(name: str) -> Handler:
    def handler(conn: psycopg.Connection, job: Job, settings: Settings) -> dict[str, Any]:
        from . import artifact_jobs

        return getattr(artifact_jobs, name)(conn, job, settings)

    return handler


HANDLERS: dict[str, Handler] = {
    "repository_sync": _sync,
    "artifact_inspect": _artifact_handler("inspect_artifact"),
    "artifact_scan": _artifact_handler("scan_artifact"),
    "artifact_purge": _artifact_handler("purge_artifact"),
    "artifact_promote": _artifact_handler("promote_artifact"),
}


def run_job(conn: psycopg.Connection, job: Job, settings: Settings, handlers: dict[str, Handler] = HANDLERS) -> str:
    handler = handlers.get(job.type)
    try:
        if handler is None:
            raise NotConfigured("no_handler", f"this worker has no handler for {job.type}")
        result = handler(conn, job, settings)
    except JobError as error:
        outcome = jobs.fail(conn, job, error)
        log.warning("job %s %s %s: %s", job.id, job.type, outcome, error)
        return outcome
    except Exception as error:  # noqa: BLE001 - any bug must still release the job
        log.exception("job %s %s crashed", job.id, job.type)
        return jobs.fail(conn, job, error)
    jobs.succeed(conn, job, result)
    log.info("job %s %s succeeded %s", job.id, job.type, result)
    return "succeeded"


def run_once(conn: psycopg.Connection, settings: Settings, handlers: dict[str, Handler] = HANDLERS) -> str | None:
    job = jobs.claim(conn, settings.worker_id)
    if job is None:
        return None
    return run_job(conn, job, settings, handlers)


def run_forever(settings: Settings) -> None:
    stopping = False

    def stop(*_: object) -> None:
        nonlocal stopping
        stopping = True
        log.info("stopping after the current job")

    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)
    conn = connect(settings.database_url)
    last_schedule = 0.0
    try:
        while not stopping:
            try:
                if time.monotonic() - last_schedule >= settings.schedule_every_seconds:
                    stale = jobs.requeue_stale(conn, settings.job_timeout_minutes)
                    due = jobs.enqueue_due_syncs(conn)
                    purges = jobs.enqueue_distribution_maintenance(conn)
                    from .digest import send_due_digests

                    from .push import send_due_pushes

                    digests = send_due_digests(conn, settings)
                    pushes = send_due_pushes(conn, settings)
                    if stale or due or purges or digests or pushes:
                        log.info("recovered %s stale jobs, scheduled %s syncs and %s purges, sent %s digests and %s pushes",
                                 stale, due, purges, digests, pushes)
                    last_schedule = time.monotonic()
                if run_once(conn, settings) is None:
                    time.sleep(settings.poll_seconds)
            except psycopg.OperationalError:
                log.exception("database connection lost, reconnecting")
                time.sleep(settings.poll_seconds)
                conn = connect(settings.database_url)
    finally:
        conn.close()
