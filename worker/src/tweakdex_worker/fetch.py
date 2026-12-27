"""Bounded, SSRF-guarded HTTP GET for repository source documents.

Only small JSON documents are fetched. Package binaries are never requested: download links found
in a source are stored as text and never followed.
"""

from __future__ import annotations

import http.client
import os
import socket
import ssl
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Protocol
from urllib.parse import urljoin, urlsplit

from . import __version__
from .errors import FetchError
from .netguard import Resolver, Target, check_url, is_public_address, resolve_target, system_resolver

USER_AGENT = f"TweakdexCrawler/{__version__} (+metadata only; never downloads packages)"
REDIRECT_CODES = {301, 302, 303, 307, 308}


@dataclass(frozen=True)
class FetchPolicy:
    max_bytes: int = 10 * 1024 * 1024
    timeout: float = 15.0
    max_redirects: int = 3
    # Test-only switches. Never enable these in production.
    allow_private: bool = False
    allow_http: bool = False
    allow_any_port: bool = False


@dataclass
class FetchResult:
    status: int  # 200 or 304
    url: str
    body: bytes = b""
    etag: str | None = None
    elapsed_ms: int = 0
    redirects: list[str] = field(default_factory=list)

    @property
    def not_modified(self) -> bool:
        return self.status == 304


class Response(Protocol):
    status: int

    def getheader(self, name: str, default: str | None = None) -> str | None: ...
    def read(self, amt: int | None = None) -> bytes: ...
    def close(self) -> None: ...


Opener = Callable[[Target, str, dict[str, str], FetchPolicy], Response]


class _PinnedHTTPSConnection(http.client.HTTPSConnection):
    """Connects to a vetted IP address while sending SNI and verifying the certificate for the host name."""

    def __init__(self, host: str, address: str, port: int, timeout: float, context: ssl.SSLContext) -> None:
        super().__init__(host, port, timeout=timeout, context=context)
        self._address = address

    def connect(self) -> None:
        sock = socket.create_connection((self._address, self.port), self.timeout)
        self.sock = self._context.wrap_socket(sock, server_hostname=self.host)  # type: ignore[attr-defined]


class _PinnedHTTPConnection(http.client.HTTPConnection):
    def __init__(self, host: str, address: str, port: int, timeout: float) -> None:
        super().__init__(host, port, timeout=timeout)
        self._address = address

    def connect(self) -> None:
        self.sock = socket.create_connection((self._address, self.port), self.timeout)


def _tls_context() -> ssl.SSLContext:
    context = ssl.create_default_context(cafile=os.environ.get("TWEAKDEX_CA_BUNDLE") or None)
    context.minimum_version = ssl.TLSVersion.TLSv1_2
    return context


def direct_opener(target: Target, path: str, headers: dict[str, str], policy: FetchPolicy) -> Response:
    """Opens a connection to the first vetted address. Used in production."""
    address = target.addresses[0]
    if urlsplit(target.url).scheme == "http":
        conn: http.client.HTTPConnection = _PinnedHTTPConnection(target.host, address, target.port, policy.timeout)
    else:
        conn = _PinnedHTTPSConnection(target.host, address, target.port, policy.timeout, _tls_context())
    conn.request("GET", path, headers=headers)
    return conn.getresponse()


def proxy_opener_from_env() -> Opener | None:
    """Development only: tunnel through HTTPS_PROXY when TWEAKDEX_FETCH_VIA_PROXY=1.

    The proxy resolves the host, so DNS pinning does not apply. Host-name checks still do.
    """
    if os.environ.get("TWEAKDEX_FETCH_VIA_PROXY") != "1":
        return None
    proxy = os.environ.get("HTTPS_PROXY") or os.environ.get("https_proxy")
    if not proxy:
        return None
    parts = urlsplit(proxy)

    def opener(target: Target, path: str, headers: dict[str, str], policy: FetchPolicy) -> Response:
        conn = http.client.HTTPSConnection(parts.hostname or "", parts.port or 80, timeout=policy.timeout, context=_tls_context())
        if parts.username:
            import base64

            token = base64.b64encode(f"{parts.username}:{parts.password or ''}".encode()).decode()
            conn.set_tunnel(target.host, target.port, headers={"Proxy-Authorization": f"Basic {token}"})
        else:
            conn.set_tunnel(target.host, target.port)
        conn.request("GET", path, headers=headers)
        return conn.getresponse()

    return opener


def _proxy_target(url: str, policy: FetchPolicy) -> Target:
    """Through a proxy the host may not resolve locally. Check the name, and the addresses when DNS works."""
    _scheme, host, port, path = check_url(url, allow_http=policy.allow_http, allow_any_port=policy.allow_any_port)
    try:
        addresses = system_resolver(host, port)
    except FetchError:
        addresses = []
    if addresses and not policy.allow_private and not all(is_public_address(a) for a in addresses):
        raise FetchError("url_private_address", f"{host} resolves to a non-public address")
    return Target(url=url, host=host, port=port, path=path, addresses=tuple(addresses) or ("via-proxy",))


def fetch_source(
    url: str,
    *,
    etag: str | None = None,
    policy: FetchPolicy = FetchPolicy(),
    resolver: Resolver | None = None,
    opener: Opener | None = None,
) -> FetchResult:
    proxy = None if opener else proxy_opener_from_env()
    use_opener = opener or proxy or direct_opener
    use_resolver = resolver or system_resolver
    started = time.monotonic()
    redirects: list[str] = []
    current = url
    for _ in range(policy.max_redirects + 1):
        if proxy is not None:
            target = _proxy_target(current, policy)
        else:
            target = resolve_target(
                current, use_resolver, allow_private=policy.allow_private,
                allow_http=policy.allow_http, allow_any_port=policy.allow_any_port,
            )
        headers = {"User-Agent": USER_AGENT, "Accept": "application/json", "Accept-Encoding": "identity", "Connection": "close"}
        if etag and not redirects:
            headers["If-None-Match"] = etag
        try:
            response = use_opener(target, target.path, headers, policy)
        except (TimeoutError, socket.timeout) as exc:
            raise FetchError("timeout", "the source did not respond in time", transient=True) from exc
        except ssl.SSLError as exc:
            raise FetchError("tls_failed", "TLS handshake or certificate check failed") from exc
        except (OSError, http.client.HTTPException) as exc:
            raise FetchError("connect_failed", f"could not connect to {target.host}", transient=True) from exc
        try:
            status = response.status
            if status in REDIRECT_CODES:
                location = response.getheader("Location")
                if not location:
                    raise FetchError("redirect_invalid", "redirect without a Location header")
                current = urljoin(current, location)
                redirects.append(current)
                continue
            if status == 304:
                return FetchResult(304, current, etag=etag, elapsed_ms=_ms(started), redirects=redirects)
            if status != 200:
                transient = status in (408, 425, 429) or status >= 500
                raise FetchError(f"http_{status}", f"the source answered HTTP {status}", transient=transient)
            body = _read_capped(response, policy.max_bytes)
            return FetchResult(200, current, body=body, etag=_clean_etag(response.getheader("ETag")),
                               elapsed_ms=_ms(started), redirects=redirects)
        finally:
            response.close()
    raise FetchError("too_many_redirects", f"more than {policy.max_redirects} redirects")


def _read_capped(response: Response, cap: int) -> bytes:
    length = response.getheader("Content-Length")
    if length is not None:
        try:
            if int(length) > cap:
                raise FetchError("too_large", f"source is larger than {cap // (1024 * 1024)} MB")
        except ValueError as exc:
            raise FetchError("bad_length", "invalid Content-Length") from exc
    chunks: list[bytes] = []
    total = 0
    while True:
        try:
            chunk = response.read(64 * 1024)
        except (TimeoutError, socket.timeout) as exc:
            raise FetchError("timeout", "the source stopped sending data", transient=True) from exc
        if not chunk:
            break
        total += len(chunk)
        if total > cap:
            raise FetchError("too_large", f"source is larger than {cap // (1024 * 1024)} MB")
        chunks.append(chunk)
    return b"".join(chunks)


def _clean_etag(value: str | None) -> str | None:
    if not value:
        return None
    value = value.strip()
    return value if 0 < len(value) <= 512 and all(32 <= ord(c) < 127 for c in value) else None


def _ms(started: float) -> int:
    return int((time.monotonic() - started) * 1000)
