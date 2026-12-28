"""Web push for update alerts (milestone 8).

Each new alert goes once to every browser subscription of its user, encrypted for that browser
(RFC 8291, aes128gcm) and signed with the site's VAPID key (RFC 8292). Only the major browser push
services are contacted: the database refuses other endpoints, and this module checks again.
Without VAPID settings the scheduler skips push and nothing is marked as sent.
"""

from __future__ import annotations

import json
import logging
import re
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

import psycopg

from .config import Settings

log = logging.getLogger("tweakdex.push")

ENDPOINT = re.compile(
    r"^https://(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|web\.push\.apple\.com"
    r"|[a-z0-9-]+\.notify\.windows\.com)/\S+$"
)
TTL_SECONDS = 24 * 60 * 60


@dataclass(frozen=True)
class Outcome:
    ok: bool
    gone: bool = False


def allowed_endpoint(endpoint: str) -> bool:
    return len(endpoint) <= 1024 and bool(ENDPOINT.fullmatch(endpoint))


def payload(app_name: str, version: str | None, slug: str, site_url: str) -> str:
    """The JSON the service worker shows. Small, plain text only, no HTML."""
    name = " ".join(str(app_name).split())[:80]
    version_text = " ".join(str(version or "").split())[:32]
    path = f"/apps/{slug}" if slug and all(c.isalnum() or c == "-" for c in slug) else "/notifications"
    return json.dumps({
        "title": name or "Tweakdex",
        "body": f"Version {version_text} is available." if version_text else "A new version is available.",
        "url": f"{site_url}{path}",
        "tag": f"tweakdex-{slug}"[:64],
    })


Sender = Callable[[dict[str, Any], str], Outcome]


def vapid_sender(settings: Settings, session: Any = None) -> Sender | None:
    """A sender using the configured VAPID key, or None when push is not configured."""
    if not settings.vapid_private_key or not settings.vapid_subject:
        return None
    if not (settings.vapid_subject.startswith("mailto:") or settings.vapid_subject.startswith("https://")):
        log.warning("VAPID_SUBJECT must start with mailto: or https://; push is off")
        return None
    from pywebpush import WebPushException, webpush

    def send(subscription: dict[str, Any], data: str) -> Outcome:
        if not allowed_endpoint(subscription["endpoint"]):
            return Outcome(ok=False, gone=True)
        try:
            webpush(
                subscription_info=subscription,
                data=data,
                vapid_private_key=settings.vapid_private_key,
                vapid_claims={"sub": settings.vapid_subject},
                ttl=TTL_SECONDS,
                timeout=10,
                requests_session=session,
            )
            return Outcome(ok=True)
        except WebPushException as exc:
            status = getattr(exc.response, "status_code", None)
            return Outcome(ok=False, gone=status in (404, 410))
        except OSError:
            return Outcome(ok=False)

    return send


def send_due_pushes(conn: psycopg.Connection, settings: Settings, sender: Sender | None = None, limit: int = 100) -> int:
    """Sends every due alert to every subscription of its user. Returns how many pushes were accepted."""
    sender = sender or vapid_sender(settings)
    if sender is None:
        return 0
    with conn.cursor() as cur:
        cur.execute("select * from public.due_push_notifications(%s)", (limit,))
        rows = cur.fetchall()
    conn.commit()
    accepted = 0
    handled: set[Any] = set()
    for row in rows:
        subscription = {"endpoint": row["endpoint"], "keys": {"p256dh": row["p256dh"], "auth": row["auth"]}}
        outcome = sender(subscription, payload(row["app_name"], row["version"], row["app_slug"], settings.site_url))
        with conn.cursor() as cur:
            cur.execute("select public.record_push_result(%s, %s, %s)", (row["subscription_id"], outcome.ok, outcome.gone))
        conn.commit()
        accepted += int(outcome.ok)
        handled.add(row["notification_id"])
    if handled:
        with conn.cursor() as cur:
            cur.execute("select public.mark_notifications_pushed(%s)", (list(handled),))
        conn.commit()
    return accepted
