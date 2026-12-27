import io
import json
import socket
import struct
import threading
import urllib.error

import pytest

from tweakdex_worker.config import Settings
from tweakdex_worker.errors import JobError
from tweakdex_worker.scanners import ClamAVScanner, VirusTotalScanner, configured_scanners

EICAR_MARKER = b"EICAR-STANDARD-ANTIVIRUS-TEST-FILE"


class FakeClamd:
    """Speaks enough of clamd's protocol (zINSTREAM, zVERSION) to exercise the real client code."""

    def __init__(self):
        self.sock = socket.socket()
        self.sock.bind(("127.0.0.1", 0))
        self.sock.listen()
        self.port = self.sock.getsockname()[1]
        self.received = []
        threading.Thread(target=self._serve, daemon=True).start()

    def _serve(self):
        while True:
            try:
                conn, _ = self.sock.accept()
            except OSError:
                return
            with conn:
                command = b""
                while not command.endswith(b"\x00"):
                    command += conn.recv(1)
                if command == b"zVERSION\x00":
                    conn.sendall(b"ClamAV 1.4.1/27500\x00")
                    continue
                data = b""
                while True:
                    size = struct.unpack(">I", self._exact(conn, 4))[0]
                    if size == 0:
                        break
                    data += self._exact(conn, size)
                self.received.append(data)
                conn.sendall(b"stream: Eicar-Signature FOUND\x00" if EICAR_MARKER in data else b"stream: OK\x00")

    @staticmethod
    def _exact(conn, n):
        buf = b""
        while len(buf) < n:
            buf += conn.recv(n - len(buf))
        return buf


@pytest.fixture(scope="module")
def clamd():
    server = FakeClamd()
    yield server
    server.sock.close()


def test_clamav_streams_the_file_and_reads_verdicts(clamd):
    scanner = ClamAVScanner("127.0.0.1", clamd.port, timeout=5)
    payload = b"x" * 200_000
    clean = scanner.scan(io.BytesIO(payload), "0" * 64)
    assert clean.verdict == "clean" and clean.engine_version == "ClamAV 1.4.1/27500"
    assert clamd.received[-1] == payload
    bad = scanner.scan(io.BytesIO(b"prefix " + EICAR_MARKER), "0" * 64)
    assert bad.verdict == "malicious" and bad.report == {"signature": "Eicar-Signature"}


def test_clamav_unreachable_is_transient():
    with pytest.raises(JobError) as info:
        ClamAVScanner("127.0.0.1", 9, timeout=2).scan(io.BytesIO(b"x"), "0" * 64)
    assert info.value.transient


class FakeResponse(io.BytesIO):
    def __enter__(self):
        return self

    def __exit__(self, *args):
        self.close()


def vt(stats=None, error=None):
    calls = []

    def opener(request, timeout):
        calls.append(request)
        if error:
            raise urllib.error.HTTPError(request.full_url, error, "x", {}, None)
        return FakeResponse(json.dumps({"data": {"attributes": {"last_analysis_stats": stats}}}).encode())

    return VirusTotalScanner("test-key", opener=opener), calls


class NoRead:
    def read(self, *a):
        raise AssertionError("VirusTotal must never receive package contents")


def test_virustotal_is_a_hash_lookup_only():
    scanner, calls = vt({"malicious": 0, "suspicious": 0, "undetected": 70})
    result = scanner.scan(NoRead(), "a" * 64)
    assert result.verdict == "clean" and calls[0].full_url.endswith("/files/" + "a" * 64)
    assert calls[0].get_header("X-apikey") == "test-key" and calls[0].get_method() == "GET"


@pytest.mark.parametrize("stats,verdict", [
    ({"malicious": 5, "undetected": 60}, "malicious"),
    ({"malicious": 1, "undetected": 60}, "suspicious"),
    ({"suspicious": 2, "undetected": 60}, "suspicious"),
    ({}, "error"),
])
def test_virustotal_verdicts(stats, verdict):
    scanner, _ = vt(stats)
    assert scanner.scan(NoRead(), "b" * 64).verdict == verdict


def test_virustotal_unknown_file_is_never_clean():
    scanner, _ = vt(error=404)
    assert scanner.scan(NoRead(), "c" * 64).verdict == "error"
    scanner, _ = vt(error=429)
    with pytest.raises(JobError) as info:
        scanner.scan(NoRead(), "c" * 64)
    assert info.value.transient
    with pytest.raises(JobError):
        scanner.scan(NoRead(), "not-a-hash")


def test_no_scanners_unless_configured():
    assert configured_scanners(Settings(database_url="x", worker_id="w")) == []
    both = configured_scanners(Settings(database_url="x", worker_id="w", clamav_host="clamd", virustotal_api_key="k"))
    assert [s.engine for s in both] == ["clamav", "virustotal"]
