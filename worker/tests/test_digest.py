"""Email digests: composition (no database) and selection and recording (database, as ios_worker)."""

from __future__ import annotations

import pytest

from tweakdex_worker.config import Settings
from tweakdex_worker.digest import Digest, compose, mailer_from_settings, send_due_digests

SETTINGS = Settings(database_url="unused", worker_id="test", site_url="https://tweakdex.example")


def test_compose_lists_updates_with_links():
    digest = compose("me@example.com", "daily", [
        {"app": "UTM", "slug": "utm", "version": "4.6.5", "build": "123"},
        {"app": "iSH", "slug": "ish", "version": "813", "build": "813"},
    ], "https://tweakdex.example")
    assert digest.subject == "Tweakdex: 2 updates today"
    assert "- UTM 4.6.5 (123)" in digest.body and "- iSH 813\n" in digest.body
    assert "https://tweakdex.example/apps/utm" in digest.body
    assert "https://tweakdex.example/notifications" in digest.body


def test_compose_cleans_listing_text():
    digest = compose("me@example.com", "weekly", [
        {"app": "Evil\r\nBcc: victim@example.com", "slug": "../../x", "version": "1\n2", "build": None},
    ], "https://tweakdex.example")
    assert "\r" not in digest.body and "Bcc: victim@example.com\n" not in digest.body
    assert "/apps/../../x" not in digest.body
    assert digest.subject == "Tweakdex: 1 update this week"


def test_compose_caps_long_digests():
    items = [{"app": f"App {n}", "slug": f"app-{n}", "version": "1.0", "build": ""} for n in range(25)]
    assert "- and 5 more" in compose("me@example.com", "daily", items, "https://x.example").body


def test_no_smtp_means_no_mailer():
    assert mailer_from_settings(SETTINGS) is None
    assert mailer_from_settings(Settings(database_url="u", worker_id="t", smtp_host="smtp.example", smtp_from="a@b.c"))
    assert "pw" not in repr(Settings(database_url="u", worker_id="t", smtp_password="pw"))


class Collect:
    def __init__(self):
        self.sent: list[Digest] = []

    def send(self, digest: Digest) -> None:
        self.sent.append(digest)


@pytest.mark.usefixtures("database")
def test_due_digests_are_sent_once(admin_conn, worker_conn):
    alice = "00000000-0000-0000-0000-0000000000a3"
    admin_conn.execute("insert into public.favorites (user_id, app_id) values (%s, '00000000-0000-0000-0000-0000000000b1') "
                       "on conflict do nothing", (alice,))
    admin_conn.execute("insert into public.notification_settings (user_id, email_digest) values (%s, 'daily') "
                       "on conflict (user_id) do update set email_digest = 'daily', last_digest_at = null", (alice,))
    version = admin_conn.execute(
        "insert into public.app_versions (app_id, version, build, released_at) "
        "values ('00000000-0000-0000-0000-0000000000b1', '9.0.0', '900', now() + interval '1 hour') returning id").fetchone()["id"]
    try:
        _digest_once(worker_conn)
    finally:
        # The database is shared by the session: leave no newer version behind for other tests.
        admin_conn.execute("delete from public.app_versions where id = %s", (version,))
        admin_conn.execute("update public.notification_settings set email_digest = 'off' where user_id = %s", (alice,))


def _digest_once(worker_conn):
    # Without SMTP settings nothing is sent or marked.
    assert send_due_digests(worker_conn, SETTINGS) == 0
    mailer = Collect()
    assert send_due_digests(worker_conn, SETTINGS, mailer) == 1
    assert mailer.sent[0].to == "alice@example.test" and "9.0.0" in mailer.sent[0].body
    assert send_due_digests(worker_conn, SETTINGS, mailer) == 0
