"""repository_sync: fetch an AltStore source, validate it and store metadata and links.

Never downloads packages. Download URLs are stored as text in a column clients cannot read.
"""

from __future__ import annotations

import time
from collections.abc import Callable
from datetime import datetime, timezone
from typing import Any

import psycopg
from psycopg.types.json import Jsonb

from .altstore import ParsedSource, parse_source
from .errors import JobError, SourceError
from .fetch import FetchPolicy, FetchResult, fetch_source
from .jobs import Job

FAILING_AFTER = 5

Fetcher = Callable[..., FetchResult]


def sync_repository(
    conn: psycopg.Connection,
    job: Job,
    *,
    fetcher: Fetcher = fetch_source,
    policy: FetchPolicy = FetchPolicy(),
) -> dict[str, Any]:
    started = time.monotonic()
    with conn.cursor() as cur:
        # RLS on the worker role only shows active or failing repositories.
        cur.execute(
            "select id, name, source_url, etag, status::text as status, consecutive_failures "
            "from public.repositories where id = %s",
            (job.repository_id,),
        )
        repo = cur.fetchone()
    conn.commit()
    if not repo:
        return {"skipped": "repository is not active"}

    try:
        result = fetcher(repo["source_url"], etag=repo["etag"], policy=policy)
        if result.not_modified:
            _record_success(conn, repo["id"], etag=repo["etag"], status="not_modified",
                            stats={"not_modified": True, "fetch_ms": result.elapsed_ms}, merge=True)
            return {"not_modified": True}
        parsed = parse_source(result.body)
        if not parsed.apps and parsed.skipped:
            raise SourceError("no_valid_apps", f"none of the {parsed.skipped} listed apps are valid")
    except JobError as error:
        _record_failure(conn, repo, error, final=not error.transient or job.last_attempt)
        raise

    stats = _store(conn, repo["id"], parsed)
    stats.update({"bytes": len(result.body), "fetch_ms": result.elapsed_ms,
                  "total_ms": int((time.monotonic() - started) * 1000)})
    if result.redirects:
        stats["redirected_to"] = result.url[:500]
    _record_success(conn, repo["id"], etag=result.etag, status="ok", stats=stats)
    return stats


def _store(conn: psycopg.Connection, repository_id: Any, parsed: ParsedSource) -> dict[str, Any]:
    # One timestamp for the whole listing, so "no longer listed" is exactly last_seen_at < listed_at.
    listed_at = datetime.now(timezone.utc)
    with conn.transaction(), conn.cursor() as cur:
        cur.execute("select lower(external_bundle_id) as b from public.repository_apps where repository_id = %s",
                    (repository_id,))
        existing = {row["b"] for row in cur.fetchall()}

        rows = []
        for app in parsed.apps:
            latest = app.latest
            rows.append((
                repository_id, app.bundle_id, app.name,
                latest.version if latest else None,
                latest.download_url if latest else None,
                Jsonb(app.payload()),
                listed_at,
            ))
        cur.executemany(
            """insert into public.repository_apps
                 (repository_id, external_bundle_id, external_name, external_version, external_download_url,
                  external_payload, last_seen_at)
               values (%s, %s, %s, %s, %s, %s, %s)
               on conflict (repository_id, external_bundle_id) do update set
                 external_name = excluded.external_name,
                 external_version = excluded.external_version,
                 external_download_url = excluded.external_download_url,
                 external_payload = excluded.external_payload,
                 last_seen_at = excluded.last_seen_at""",
            rows,
        )

        # Match unlinked listings to the one approved app with the same bundle ID, if exactly one exists.
        cur.execute(
            """update public.repository_apps ra set app_id = m.app_id
               from (
                 select lower(bundle_id) as b, (array_agg(id))[1] as app_id, count(*) as n
                 from public.apps where moderation_status = 'approved' group by lower(bundle_id)
               ) m
               where ra.repository_id = %s and ra.app_id is null
                 and lower(ra.external_bundle_id) = m.b and m.n = 1""",
            (repository_id,),
        )
        matched = cur.rowcount

        # Import versions only for listings staff marked as the app's version source.
        cur.execute(
            "select lower(external_bundle_id) as b, app_id from public.repository_apps "
            "where repository_id = %s and version_source and app_id is not null",
            (repository_id,),
        )
        sources = {row["b"]: row["app_id"] for row in cur.fetchall()}
        version_rows = [
            (sources[app.bundle_id.lower()], v.version, v.build, v.min_os_version, v.release_notes, v.released_at,
             repository_id)
            for app in parsed.apps if app.bundle_id.lower() in sources
            for v in app.versions
        ]
        imported = 0
        for row in version_rows:
            cur.execute(
                """insert into public.app_versions
                     (app_id, version, build, min_os_version, release_notes, released_at, source_repository_id)
                   values (%s, %s, %s, %s, %s, %s, %s)
                   on conflict (app_id, version, build) do nothing""",
                row,
            )
            imported += cur.rowcount

    listed = {app.bundle_id.lower() for app in parsed.apps}
    return {
        "apps": len(parsed.apps),
        "new": len(listed - existing),
        "no_longer_listed": len(existing - listed),
        "matched": matched,
        "versions_imported": imported,
        "skipped": parsed.skipped,
        "warnings": len(parsed.warnings),
        "listed_at": listed_at.isoformat(),
    }


def _record_success(conn: psycopg.Connection, repository_id: Any, *, etag: str | None, status: str,
                    stats: dict[str, Any], merge: bool = False) -> None:
    """A not-modified sync keeps the previous listing stats (including listed_at) and adds to them."""
    with conn.cursor() as cur:
        cur.execute(
            """update public.repositories set
                 etag = %s, last_synced_at = now(), last_attempt_at = now(), last_sync_status = %s,
                 last_error = null, consecutive_failures = 0, status = 'active',
                 last_sync_stats = case when %s then coalesce(last_sync_stats, '{}'::jsonb) || %s else %s end
               where id = %s""",
            (etag, status, merge, Jsonb(stats), Jsonb(stats), repository_id),
        )
    conn.commit()


def _record_failure(conn: psycopg.Connection, repo: dict[str, Any], error: JobError, *, final: bool) -> None:
    """Every failed attempt is visible to staff. Only a final failure counts towards 'failing'."""
    conn.rollback()
    failures = repo["consecutive_failures"] + (1 if final else 0)
    with conn.cursor() as cur:
        cur.execute(
            """update public.repositories set
                 last_attempt_at = now(), last_sync_status = 'error', last_error = %s,
                 consecutive_failures = %s,
                 status = case when %s >= %s then 'failing'::public.repository_status else status end
               where id = %s""",
            (str(error)[:2000], failures, failures, FAILING_AFTER, repo["id"]),
        )
    conn.commit()
