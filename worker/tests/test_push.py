"""Web push: payloads, endpoint checks, real RFC 8291 encryption with throwaway keys, and the database flow.

Keys are generated inside the tests and never stored. No push service is contacted.
"""

from __future__ import annotations

import base64
import json
import os

import http_ece
import pytest
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec

from tweakdex_worker.config import Settings
from tweakdex_worker.push import Outcome, allowed_endpoint, payload, send_due_pushes, vapid_sender


def b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def vapid_settings(**extra) -> Settings:
    key = ec.generate_private_key(ec.SECP256R1())
    raw = key.private_numbers().private_value.to_bytes(32, "big")
    return Settings(database_url="unused", worker_id="test", site_url="https://tweakdex.example",
                    vapid_private_key=b64(raw), vapid_subject="mailto:admin@example.com", **extra)


def browser():
    """A browser's push keys, as PushManager.subscribe would create them."""
    key = ec.generate_private_key(ec.SECP256R1())
    public = key.public_key().public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)
    auth = os.urandom(16)
    return key, {"p256dh": b64(public), "auth": b64(auth)}, auth


class FakeSession:
    def __init__(self, status=201):
        self.status, self.calls = status, []

    def post(self, url, data=None, headers=None, timeout=None, **_):
        self.calls.append({"url": url, "data": data, "headers": headers})
        response = type("Response", (), {"status_code": self.status, "reason": "test", "text": "", "headers": {}})()
        return response


def test_only_major_push_services_are_contacted():
    assert allowed_endpoint("https://fcm.googleapis.com/fcm/send/abc")
    assert allowed_endpoint("https://web.push.apple.com/QGx")
    assert allowed_endpoint("https://updates.push.services.mozilla.com/wpush/v2/x")
    assert allowed_endpoint("https://wns2-db5p.notify.windows.com/w/?token=x")
    for bad in ["http://fcm.googleapis.com/x", "https://fcm.googleapis.com.evil.example/x", "https://127.0.0.1/x",
                "https://evil.example/fcm.googleapis.com/x", "https://web.push.apple.com", "https://x.notify.windows.com.evil/x"]:
        assert not allowed_endpoint(bad), bad


def test_payload_is_small_plain_json():
    data = json.loads(payload("UTM\n<b>SE</b>", "4.6.5", "utm", "https://tweakdex.example"))
    assert data == {"title": "UTM <b>SE</b>", "body": "Version 4.6.5 is available.",
                    "url": "https://tweakdex.example/apps/utm", "tag": "tweakdex-utm"}
    assert json.loads(payload("X", None, "../x", "https://t.example"))["url"] == "https://t.example/notifications"


def test_push_is_off_without_vapid_settings():
    assert vapid_sender(Settings(database_url="u", worker_id="t")) is None
    assert vapid_sender(vapid_settings().__class__(database_url="u", worker_id="t", vapid_private_key="x",
                                                   vapid_subject="admin@example.com")) is None
    assert "vapid_private_key='" not in repr(vapid_settings())


def test_sends_an_encrypted_signed_push_the_browser_can_read():
    key, keys, auth = browser()
    session = FakeSession()
    send = vapid_sender(vapid_settings(), session=session)
    body = payload("UTM", "4.6.5", "utm", "https://tweakdex.example")
    assert send({"endpoint": "https://fcm.googleapis.com/fcm/send/abc", "keys": keys}, body) == Outcome(ok=True)

    call = session.calls[0]
    assert call["url"] == "https://fcm.googleapis.com/fcm/send/abc"
    assert call["headers"]["content-encoding"] == "aes128gcm"
    assert call["headers"]["ttl"] == "86400"
    assert call["headers"]["authorization"].startswith("vapid t=")
    plain = http_ece.decrypt(call["data"], private_key=key, auth_secret=auth, version="aes128gcm")
    assert json.loads(plain) == json.loads(body)


@pytest.mark.parametrize(("status", "outcome"), [(410, Outcome(ok=False, gone=True)), (404, Outcome(ok=False, gone=True)),
                                                 (429, Outcome(ok=False, gone=False))])
def test_push_service_answers(status, outcome):
    _, keys, _ = browser()
    send = vapid_sender(vapid_settings(), session=FakeSession(status))
    assert send({"endpoint": "https://web.push.apple.com/x", "keys": keys}, "{}") == outcome


def test_a_disallowed_endpoint_is_never_contacted():
    _, keys, _ = browser()
    session = FakeSession()
    send = vapid_sender(vapid_settings(), session=session)
    assert send({"endpoint": "https://evil.example/x", "keys": keys}, "{}") == Outcome(ok=False, gone=True)
    assert session.calls == []


@pytest.mark.usefixtures("database")
def test_due_alerts_are_pushed_once(admin_conn, worker_conn):
    alice = "00000000-0000-0000-0000-0000000000a3"
    _, keys, _ = browser()
    admin_conn.execute("insert into public.favorites (user_id, app_id) values (%s, '00000000-0000-0000-0000-0000000000b1') "
                       "on conflict do nothing", (alice,))
    admin_conn.execute("insert into public.push_subscriptions (user_id, endpoint, p256dh, auth) values (%s, %s, %s, %s)",
                       (alice, "https://fcm.googleapis.com/fcm/send/worker-test", keys["p256dh"], keys["auth"]))
    version = admin_conn.execute(
        "insert into public.app_versions (app_id, version, build, released_at) "
        "values ('00000000-0000-0000-0000-0000000000b1', '10.0.0', '1000', now() + interval '2 hours') returning id").fetchone()["id"]
    try:
        _push_once(admin_conn, worker_conn)
    finally:
        # The database is shared by the session: leave no newer version behind for other tests.
        admin_conn.execute("delete from public.app_versions where id = %s", (version,))
        admin_conn.execute("delete from public.push_subscriptions where endpoint = %s",
                           ("https://fcm.googleapis.com/fcm/send/worker-test",))


def _push_once(admin_conn, worker_conn):
    sent = []

    def sender(subscription, data):
        sent.append((subscription["endpoint"], json.loads(data)))
        return Outcome(ok=True)

    settings = Settings(database_url="u", worker_id="t", site_url="https://tweakdex.example")
    assert send_due_pushes(worker_conn, settings) == 0  # no VAPID settings: nothing happens
    assert send_due_pushes(worker_conn, settings, sender) >= 1
    assert ("https://fcm.googleapis.com/fcm/send/worker-test",
            {"title": "Signal Notes", "body": "Version 10.0.0 is available.",
             "url": "https://tweakdex.example/apps/signal-notes", "tag": "tweakdex-signal-notes"}) in sent
    assert send_due_pushes(worker_conn, settings, sender) == 0
    gone = admin_conn.execute("select last_success_at from public.push_subscriptions where endpoint = %s",
                              ("https://fcm.googleapis.com/fcm/send/worker-test",)).fetchone()
    assert gone["last_success_at"] is not None
