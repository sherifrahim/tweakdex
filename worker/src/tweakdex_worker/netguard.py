"""Outbound request guard (SSRF defence).

Repository URLs come from the public, so every fetch is checked before a socket opens:
https only, port 443, no credentials in the URL, a host name (not an IP literal) that resolves
only to public unicast addresses. The fetcher then connects to the vetted address itself, so a
second DNS answer (rebinding) cannot redirect the connection.
"""

from __future__ import annotations

import ipaddress
import socket
from collections.abc import Callable
from dataclasses import dataclass
from urllib.parse import urlsplit

from .errors import FetchError

Resolver = Callable[[str, int], list[str]]

BLOCKED_SUFFIXES = (".localhost", ".local", ".internal", ".home.arpa", ".lan", ".corp", ".intranet")

# Ranges that are not routable on the public internet or belong to cloud metadata services.
_EXTRA_BLOCKED = [ipaddress.ip_network(n) for n in (
    "100.64.0.0/10",   # carrier-grade NAT
    "192.0.0.0/24",    # IETF protocol assignments
    "198.18.0.0/15",   # benchmarking
    "64:ff9b::/96",    # NAT64 (maps to IPv4, could reach private space)
    "2002::/16",       # 6to4
)]


@dataclass(frozen=True)
class Target:
    url: str
    host: str
    port: int
    path: str
    addresses: tuple[str, ...]


def system_resolver(host: str, port: int) -> list[str]:
    try:
        infos = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    except socket.gaierror as exc:
        raise FetchError("dns_failed", f"could not resolve {host}", transient=True) from exc
    return sorted({info[4][0] for info in infos})


def is_public_address(address: str) -> bool:
    try:
        ip = ipaddress.ip_address(address.split("%", 1)[0])
    except ValueError:
        return False
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped:
        ip = ip.ipv4_mapped
    if (
        ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_multicast or ip.is_reserved
        or ip.is_unspecified or not ip.is_global
    ):
        return False
    return not any(ip in net for net in _EXTRA_BLOCKED if net.version == ip.version)


def check_url(url: str, *, allow_http: bool = False, allow_any_port: bool = False) -> tuple[str, int, str, str]:
    """Validates the URL's form. Returns (scheme, host, port, path_with_query)."""
    if len(url) > 2048:
        raise FetchError("url_invalid", "URL is too long")
    try:
        parts = urlsplit(url)
        port = parts.port
    except ValueError as exc:
        raise FetchError("url_invalid", "URL is malformed") from exc
    scheme = parts.scheme.lower()
    if scheme != "https" and not (allow_http and scheme == "http"):
        raise FetchError("url_scheme", "only https URLs are fetched")
    if parts.username or parts.password:
        raise FetchError("url_credentials", "URLs with credentials are not fetched")
    host = (parts.hostname or "").rstrip(".").lower()
    if not host:
        raise FetchError("url_invalid", "URL has no host")
    default_port = 443 if scheme == "https" else 80
    port = port or default_port
    if port != default_port and not allow_any_port:
        raise FetchError("url_port", "only the default port is allowed")
    try:
        ipaddress.ip_address(host)
        is_literal = True
    except ValueError:
        is_literal = False
    if is_literal:
        raise FetchError("url_ip_literal", "IP address URLs are not fetched; use a host name")
    if host == "localhost" or host.endswith(BLOCKED_SUFFIXES) or "." not in host:
        raise FetchError("url_private_host", "host name is not public")
    path = parts.path or "/"
    if parts.query:
        path += "?" + parts.query
    return scheme, host, port, path


def resolve_target(
    url: str,
    resolver: Resolver = system_resolver,
    *,
    allow_private: bool = False,
    allow_http: bool = False,
    allow_any_port: bool = False,
) -> Target:
    """Checks the URL and resolves it. Every resolved address must be public (unless allow_private, for tests)."""
    _scheme, host, port, path = check_url(url, allow_http=allow_http, allow_any_port=allow_any_port)
    addresses = resolver(host, port)
    if not addresses:
        raise FetchError("dns_failed", f"{host} has no addresses", transient=True)
    if not allow_private:
        blocked = [a for a in addresses if not is_public_address(a)]
        if blocked:
            raise FetchError("url_private_address", f"{host} resolves to a non-public address")
    return Target(url=url, host=host, port=port, path=path, addresses=tuple(addresses))
