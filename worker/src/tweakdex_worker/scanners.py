"""Malware scanning adapters.

Two real providers are implemented and both are off until configured:
- ClamAV through clamd's INSTREAM protocol (self-hosted, CLAMAV_HOST).
- VirusTotal by SHA-256 lookup only (VIRUSTOTAL_API_KEY). Packages are never uploaded to it.
With neither configured, scan jobs fail with a clear "not configured" error and nothing is marked clean.
A package is only ever distributable with at least one clean verdict (see public.artifact_is_distributable).
"""

from __future__ import annotations

import json
import socket
import struct
import urllib.error
import urllib.request
from dataclasses import dataclass, field
from typing import Any, BinaryIO, Protocol

from .config import Settings
from .errors import JobError

CHUNK = 64 * 1024


@dataclass
class ScanResult:
    engine: str
    verdict: str  # clean | suspicious | malicious | error
    detections: int = 0
    engine_version: str | None = None
    report: dict[str, Any] = field(default_factory=dict)


class Scanner(Protocol):
    engine: str

    def scan(self, stream: BinaryIO, sha256: str) -> ScanResult: ...


class ClamAVScanner:
    engine = "clamav"

    def __init__(self, host: str, port: int = 3310, timeout: float = 120.0, max_bytes: int = 4 * 1024**3) -> None:
        self.host, self.port, self.timeout, self.max_bytes = host, port, timeout, max_bytes

    def _command(self, sock: socket.socket, command: bytes) -> bytes:
        sock.sendall(b"z" + command + b"\x00")
        return _read_reply(sock)

    def version(self) -> str | None:
        try:
            with socket.create_connection((self.host, self.port), self.timeout) as sock:
                return self._command(sock, b"VERSION").decode(errors="replace").strip("\x00\n ")[:64] or None
        except OSError:
            return None

    def scan(self, stream: BinaryIO, sha256: str) -> ScanResult:
        try:
            with socket.create_connection((self.host, self.port), self.timeout) as sock:
                sock.sendall(b"zINSTREAM\x00")
                total = 0
                while chunk := stream.read(CHUNK):
                    total += len(chunk)
                    if total > self.max_bytes:
                        raise JobError("scan_too_large", "package exceeds the scanner's size limit")
                    sock.sendall(struct.pack(">I", len(chunk)) + chunk)
                sock.sendall(struct.pack(">I", 0))
                reply = _read_reply(sock).decode(errors="replace").strip("\x00\n ")
        except OSError as exc:
            raise JobError("scanner_unreachable", "ClamAV did not answer", transient=True) from exc
        # Replies: "stream: OK", "stream: Eicar-Test-Signature FOUND", "INSTREAM size limit exceeded. ERROR"
        if reply.endswith("FOUND"):
            signature = reply.removeprefix("stream:").removesuffix("FOUND").strip()[:200]
            return ScanResult(self.engine, "malicious", 1, self.version(), {"signature": signature})
        if reply.endswith("OK"):
            return ScanResult(self.engine, "clean", 0, self.version(), {})
        return ScanResult(self.engine, "error", 0, None, {"reply": reply[:200]})


def _read_reply(sock: socket.socket, limit: int = 4096) -> bytes:
    data = b""
    while not data.endswith(b"\x00") and len(data) < limit:
        chunk = sock.recv(1024)
        if not chunk:
            break
        data += chunk
    return data


class VirusTotalScanner:
    """Looks a file up by hash. Unknown files are reported as an error, not as clean."""

    engine = "virustotal"
    endpoint = "https://www.virustotal.com/api/v3/files/"

    def __init__(self, api_key: str, timeout: float = 30.0, opener: Any = None) -> None:
        self.api_key, self.timeout = api_key, timeout
        self.opener = opener or urllib.request.urlopen

    def scan(self, stream: BinaryIO, sha256: str) -> ScanResult:
        if len(sha256) != 64 or any(c not in "0123456789abcdef" for c in sha256):
            raise JobError("scan_bad_hash", "invalid SHA-256")
        request = urllib.request.Request(self.endpoint + sha256, headers={"x-apikey": self.api_key, "Accept": "application/json"})
        try:
            with self.opener(request, timeout=self.timeout) as response:
                body = json.loads(response.read(2 * 1024 * 1024))
        except urllib.error.HTTPError as exc:
            if exc.code == 404:
                return ScanResult(self.engine, "error", 0, None, {"reason": "unknown_to_virustotal"})
            if exc.code in (401, 403):
                raise JobError("scanner_auth", "VirusTotal rejected the API key") from exc
            raise JobError("scanner_http", f"VirusTotal answered HTTP {exc.code}", transient=exc.code in (429, 500, 502, 503, 504)) from exc
        except (urllib.error.URLError, TimeoutError, json.JSONDecodeError) as exc:
            raise JobError("scanner_unreachable", "VirusTotal did not answer", transient=True) from exc
        stats = (((body or {}).get("data") or {}).get("attributes") or {}).get("last_analysis_stats") or {}
        malicious = int(stats.get("malicious", 0) or 0)
        suspicious = int(stats.get("suspicious", 0) or 0)
        report = {k: int(v) for k, v in stats.items() if isinstance(v, int)}
        if malicious >= 2:
            return ScanResult(self.engine, "malicious", malicious, None, report)
        if malicious or suspicious:
            return ScanResult(self.engine, "suspicious", malicious + suspicious, None, report)
        if not stats:
            return ScanResult(self.engine, "error", 0, None, {"reason": "no_analysis"})
        return ScanResult(self.engine, "clean", 0, None, report)


def configured_scanners(settings: Settings) -> list[Scanner]:
    scanners: list[Scanner] = []
    if settings.clamav_host:
        scanners.append(ClamAVScanner(settings.clamav_host, settings.clamav_port))
    if settings.virustotal_api_key:
        scanners.append(VirusTotalScanner(settings.virustotal_api_key))
    return scanners
