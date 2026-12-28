"""Email digests of update alerts (milestone 8).

Plain text only, built from catalogue data the database returns, with every value cleaned so nothing
from an app listing can add mail headers or break lines. Sending needs SMTP settings; without them the
scheduler skips digests and nothing is marked as sent.
"""

from __future__ import annotations

import logging
import smtplib
import ssl
from dataclasses import dataclass
from email.message import EmailMessage
from email.utils import formataddr, parseaddr
from typing import Any, Protocol

import psycopg

from .config import Settings

log = logging.getLogger("tweakdex.digest")
MAX_ITEMS = 20


@dataclass(frozen=True)
class Digest:
    to: str
    subject: str
    body: str


class Mailer(Protocol):
    def send(self, digest: Digest) -> None: ...


def _clean(value: Any, limit: int = 120) -> str:
    text = "" if value is None else str(value)
    text = "".join(ch if ch.isprintable() else " " for ch in text)
    return " ".join(text.split())[:limit]


def compose(email: str, frequency: str, items: list[dict[str, Any]], site_url: str) -> Digest:
    count = len(items)
    noun = "update" if count == 1 else "updates"
    period = "this week" if frequency == "weekly" else "today"
    lines = [f"{count} {noun} to apps in your Tweakdex library {period}:", ""]
    for item in items[:MAX_ITEMS]:
        version = _clean(item.get("version"), 64)
        build = _clean(item.get("build"), 64)
        label = f"{version} ({build})" if build and build != version else version
        slug = _clean(item.get("slug"), 120)
        lines.append(f"- {_clean(item.get('app'))} {label}".rstrip())
        if slug and all(ch.isalnum() or ch == "-" for ch in slug):
            lines.append(f"  {site_url}/apps/{slug}")
    if count > MAX_ITEMS:
        lines.append(f"- and {count - MAX_ITEMS} more")
    lines += ["", f"Your library: {site_url}/library",
              f"Change or stop these emails: {site_url}/notifications"]
    return Digest(to=email, subject=f"Tweakdex: {count} {noun} {period}", body="\n".join(lines) + "\n")


class SMTPMailer:
    """SMTP with STARTTLS (or implicit TLS on port 465). Certificates are always verified."""

    def __init__(self, settings: Settings) -> None:
        self.settings = settings

    def send(self, digest: Digest) -> None:
        s = self.settings
        message = EmailMessage()
        message["From"] = s.smtp_from or ""
        message["To"] = formataddr(("", digest.to))
        message["Subject"] = digest.subject
        message.set_content(digest.body)
        context = ssl.create_default_context()
        if s.smtp_port == 465:
            client: smtplib.SMTP = smtplib.SMTP_SSL(s.smtp_host or "", s.smtp_port, context=context, timeout=30)
        else:
            client = smtplib.SMTP(s.smtp_host or "", s.smtp_port, timeout=30)
            client.starttls(context=context)
        with client:
            if s.smtp_username:
                client.login(s.smtp_username, s.smtp_password or "")
            client.send_message(message)


def mailer_from_settings(settings: Settings) -> Mailer | None:
    if not settings.smtp_host or not settings.smtp_from:
        return None
    return SMTPMailer(settings)


def send_due_digests(conn: psycopg.Connection, settings: Settings, mailer: Mailer | None = None, limit: int = 50) -> int:
    """Sends every due digest. Returns how many went out. A failed send is retried on the next pass."""
    mailer = mailer or mailer_from_settings(settings)
    if mailer is None:
        return 0
    with conn.cursor() as cur:
        cur.execute("select * from public.due_email_digests(%s)", (limit,))
        due = cur.fetchall()
    conn.commit()
    sent = 0
    for row in due:
        address = parseaddr(row["email"] or "")[1]
        if "@" not in address or any(c in address for c in "\r\n,;"):
            continue
        try:
            mailer.send(compose(address, row["frequency"], list(row["items"] or []), settings.site_url))
        except (smtplib.SMTPException, OSError) as exc:
            log.warning("digest for %s not sent: %s", row["user_id"], type(exc).__name__)
            continue
        with conn.cursor() as cur:
            cur.execute("select public.record_email_digest(%s, %s)", (row["user_id"], row["notification_ids"]))
        conn.commit()
        sent += 1
    return sent
