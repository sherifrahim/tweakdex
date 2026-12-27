"""repository_sync against a real Postgres with the real migrations, running as the ios_worker role."""

from __future__ import annotations

import time
import uuid

import pytest

from tweakdex_worker import jobs
from tweakdex_worker.config import Settings
from tweakdex_worker.errors import FetchError
from tweakdex_worker.fetch import FetchResult
from tweakdex_worker.jobs import Job
from tweakdex_worker.runner import HANDLERS, run_once
from tweakdex_worker.sync import FAILING_AFTER, sync_repository

from sources import app, source

pytestmark = pytest.mark.usefixtures("database")

NOTES_APP = "00000000-0000-0000-0000-0000000000b1"  # approved fixture app, bundle org.openlabs.notes


def make_repo(admin_conn, status="active") -> uuid.UUID:
    repo_id = uuid.uuid4()
    slug = f"repo-{repo_id.hex[:8]}"
    admin_conn.execute(
        "insert into public.repositories (id, name, slug, source_url, status) values (%s, %s, %s, %s, %s)",
        (repo_id, slug, slug, f"https://{slug}.example.org/apps.json", status),
    )
    return repo_id


def job_for(repo_id, attempts=1, max_attempts=5) -> Job:
    return Job(id=uuid.uuid4(), type="repository_sync", repository_id=repo_id, artifact_id=None, payload={},
               attempts=attempts, max_attempts=max_attempts)


class FakeFetcher:
    def __init__(self, *responses):
        self.responses = list(responses)
        self.calls: list[dict] = []

    def __call__(self, url, *, etag=None, policy=None):
        self.calls.append({"url": url, "etag": etag})
        response = self.responses.pop(0)
        if isinstance(response, Exception):
            raise response
        return response


def ok(body: bytes, etag: str | None = '"e1"') -> FetchResult:
    return FetchResult(200, "https://x.example/apps.json", body=body, etag=etag)


def test_sync_stores_metadata_and_links_and_matches_apps(admin_conn, worker_conn):
    repo = make_repo(admin_conn)
    body = source(app("org.openlabs.notes", versions=2), app("org.example.unknown"))
    stats = sync_repository(worker_conn, job_for(repo), fetcher=FakeFetcher(ok(body)))
    assert stats["apps"] == 2 and stats["new"] == 2 and stats["matched"] == 1 and stats["versions_imported"] == 0

    rows = {r["external_bundle_id"]: r for r in admin_conn.execute(
        "select * from public.repository_apps where repository_id = %s", (repo,)).fetchall()}
    notes = rows["org.openlabs.notes"]
    assert str(notes["app_id"]) == NOTES_APP and notes["external_version"] == "1.2.0"
    assert notes["external_download_url"] == "https://downloads.example.org/org.openlabs.notes-2.ipa"
    assert "downloads.example.org" not in str(notes["external_payload"])
    assert rows["org.example.unknown"]["app_id"] is None

    repo_row = admin_conn.execute("select * from public.repositories where id = %s", (repo,)).fetchone()
    assert repo_row["last_sync_status"] == "ok" and repo_row["etag"] == '"e1"' and repo_row["last_error"] is None
    assert repo_row["last_sync_stats"]["apps"] == 2
    # Nothing was downloaded: no artifacts were created for the listed packages.
    assert admin_conn.execute("select count(*) as n from public.artifacts where origin = 'repository' "
                              "and source_url like 'https://downloads.example.org/%'").fetchone()["n"] == 0


def test_versions_import_only_from_a_staff_marked_source(admin_conn, worker_conn):
    repo = make_repo(admin_conn)
    body = source(app("org.openlabs.notes", versions=3))
    sync_repository(worker_conn, job_for(repo), fetcher=FakeFetcher(ok(body)))
    admin_conn.execute("update public.repository_apps set version_source = true "
                       "where repository_id = %s and external_bundle_id = 'org.openlabs.notes'", (repo,))
    stats = sync_repository(worker_conn, job_for(repo), fetcher=FakeFetcher(ok(body)))
    assert stats["versions_imported"] == 3 and stats["new"] == 0
    versions = admin_conn.execute(
        "select version, build, min_os_version, source_repository_id from public.app_versions "
        "where app_id = %s and source_repository_id = %s order by version", (NOTES_APP, repo)).fetchall()
    assert [v["version"] for v in versions] == ["1.1.0", "1.2.0", "1.3.0"]
    assert versions[0]["min_os_version"] == "16.0"
    again = sync_repository(worker_conn, job_for(repo), fetcher=FakeFetcher(ok(body)))
    assert again["versions_imported"] == 0
    admin_conn.execute("update public.repository_apps set version_source = false where repository_id = %s", (repo,))


def test_etag_and_not_modified(admin_conn, worker_conn):
    repo = make_repo(admin_conn)
    fetcher = FakeFetcher(ok(source(app("org.example.etag"))), FetchResult(304, "https://x", etag=None))
    sync_repository(worker_conn, job_for(repo), fetcher=fetcher)
    assert sync_repository(worker_conn, job_for(repo), fetcher=fetcher) == {"not_modified": True}
    assert fetcher.calls[1]["etag"] == '"e1"'
    row = admin_conn.execute("select last_sync_status, etag from public.repositories where id = %s", (repo,)).fetchone()
    assert row == {"last_sync_status": "not_modified", "etag": '"e1"'}


def test_listings_dropped_from_the_source_are_counted(admin_conn, worker_conn):
    repo = make_repo(admin_conn)
    sync_repository(worker_conn, job_for(repo), fetcher=FakeFetcher(ok(source(app("org.a.one"), app("org.a.two")))))
    stats = sync_repository(worker_conn, job_for(repo), fetcher=FakeFetcher(ok(source(app("org.a.one")))))
    assert stats["no_longer_listed"] == 1
    sync_repository(worker_conn, job_for(repo), fetcher=FakeFetcher(FetchResult(304, "https://x")))
    rows = admin_conn.execute(
        "select ra.external_bundle_id, ra.last_seen_at < (r.last_sync_stats ->> 'listed_at')::timestamptz as stale, "
        "r.last_sync_stats ->> 'not_modified' as nm "
        "from public.repository_apps ra join public.repositories r on r.id = ra.repository_id "
        "where r.id = %s order by 1", (repo,)).fetchall()
    # A 304 keeps the listing time, so only the dropped app reads as no longer listed.
    assert [(r["external_bundle_id"], r["stale"]) for r in rows] == [("org.a.one", False), ("org.a.two", True)]
    assert rows[0]["nm"] == "true"


def test_failures_back_off_and_mark_the_repository_failing(admin_conn, worker_conn):
    repo = make_repo(admin_conn)
    transient = FetchError("http_503", "the source answered HTTP 503", transient=True)
    with pytest.raises(FetchError):
        sync_repository(worker_conn, job_for(repo, attempts=1), fetcher=FakeFetcher(transient))
    row = admin_conn.execute("select * from public.repositories where id = %s", (repo,)).fetchone()
    assert row["consecutive_failures"] == 0 and row["last_sync_status"] == "error" and "503" in row["last_error"]

    for expected in range(1, FAILING_AFTER + 1):
        with pytest.raises(FetchError):
            sync_repository(worker_conn, job_for(repo, attempts=5, max_attempts=5), fetcher=FakeFetcher(transient))
        row = admin_conn.execute("select * from public.repositories where id = %s", (repo,)).fetchone()
        assert row["consecutive_failures"] == expected
    assert row["status"] == "failing"

    sync_repository(worker_conn, job_for(repo), fetcher=FakeFetcher(ok(source(app("org.example.back")))))
    row = admin_conn.execute("select * from public.repositories where id = %s", (repo,)).fetchone()
    assert row["status"] == "active" and row["consecutive_failures"] == 0


def test_invalid_source_fails_permanently(admin_conn, worker_conn):
    repo = make_repo(admin_conn)
    with pytest.raises(Exception) as info:
        sync_repository(worker_conn, job_for(repo), fetcher=FakeFetcher(ok(b"<html>not json</html>")))
    assert info.value.code == "not_json"
    row = admin_conn.execute("select consecutive_failures from public.repositories where id = %s", (repo,)).fetchone()
    assert row["consecutive_failures"] == 1


def test_pending_repositories_are_never_fetched(admin_conn, worker_conn):
    repo = make_repo(admin_conn, status="pending")
    fetcher = FakeFetcher()
    assert sync_repository(worker_conn, job_for(repo), fetcher=fetcher) == {"skipped": "repository is not active"}
    assert fetcher.calls == []


def test_thousand_app_source_syncs_within_the_exit_criterion(admin_conn, worker_conn):
    repo = make_repo(admin_conn)
    body = source(*[app(f"org.bulk.app{i}", versions=3) for i in range(1000)])
    started = time.monotonic()
    stats = sync_repository(worker_conn, job_for(repo), fetcher=FakeFetcher(ok(body)))
    elapsed = time.monotonic() - started
    assert stats["apps"] == 1000 and elapsed < 30, elapsed


def test_scheduler_and_runner_end_to_end(admin_conn, worker_conn):
    repo = make_repo(admin_conn)
    queued = jobs.enqueue_due_syncs(worker_conn)
    assert queued >= 1
    assert jobs.enqueue_due_syncs(worker_conn) == 0  # deduplicated while a sync is queued

    body = source(app("org.example.e2e"))
    handlers = dict(HANDLERS)
    handlers["repository_sync"] = lambda conn, job, settings: sync_repository(
        conn, job, fetcher=lambda url, etag=None, policy=None: ok(body))
    settings = Settings(database_url="unused", worker_id="test-worker")
    # Repositories from other tests may be due as well. Drain the queue.
    for _ in range(50):
        if run_once(worker_conn, settings, handlers) is None:
            break
    job = admin_conn.execute(
        "select status, attempts, payload, locked_at from public.ingestion_jobs "
        "where repository_id = %s order by created_at desc limit 1", (repo,)).fetchone()
    assert job["status"] == "succeeded" and job["attempts"] == 1 and job["locked_at"] is None
    assert job["payload"]["result"]["apps"] == 1
    # Synced just now, so it is not due again.
    assert admin_conn.execute("select count(*) as n from public.ingestion_jobs where repository_id = %s and status = 'queued'",
                              (repo,)).fetchone()["n"] == 0


def test_imported_versions_notify_people_who_saved_the_app(admin_conn, worker_conn):
    alice = "00000000-0000-0000-0000-0000000000a3"
    admin_conn.execute("insert into public.favorites (user_id, app_id) values (%s, %s) on conflict do nothing", (alice, NOTES_APP))
    admin_conn.execute("update public.repository_apps set version_source = false where app_id = %s", (NOTES_APP,))
    repo = make_repo(admin_conn)
    sync_repository(worker_conn, job_for(repo), fetcher=FakeFetcher(ok(source(app("org.openlabs.notes", versions=1)))))
    admin_conn.execute("update public.repository_apps set version_source = true where repository_id = %s", (repo,))
    newer = app("org.openlabs.notes", versions=1)
    newer["versions"][0].update(version="9.0.0", buildVersion="900", date="2027-01-01T00:00:00Z")
    sync_repository(worker_conn, job_for(repo), fetcher=FakeFetcher(ok(source(newer))))
    notes = admin_conn.execute(
        "select v.version from public.notifications n join public.app_versions v on v.id = n.app_version_id "
        "where n.user_id = %s and n.app_id = %s and n.read_at is null", (alice, NOTES_APP)).fetchall()
    assert [n["version"] for n in notes] == ["9.0.0"]
    admin_conn.execute("update public.repository_apps set version_source = false where repository_id = %s", (repo,))
