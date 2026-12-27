"""Exercises the real HTTP client against a local server. Test-only policy switches allow loopback and plain HTTP."""

import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest

from tweakdex_worker.errors import FetchError
from tweakdex_worker.fetch import FetchPolicy, fetch_source

BODY = b'{"name":"Local","apps":[]}'


class Handler(BaseHTTPRequestHandler):
    hits: list[tuple[str, dict]] = []

    def log_message(self, *args):  # keep test output quiet
        pass

    def do_GET(self):
        Handler.hits.append((self.path, dict(self.headers)))
        if self.path == "/source.json":
            if self.headers.get("If-None-Match") == '"v1"':
                self.send_response(304)
                self.end_headers()
                return
            self.send_response(200)
            self.send_header("ETag", '"v1"')
            self.send_header("Content-Length", str(len(BODY)))
            self.end_headers()
            self.wfile.write(BODY)
        elif self.path == "/redirect":
            self.send_response(302)
            self.send_header("Location", "/source.json")
            self.end_headers()
        elif self.path == "/redirect-private":
            self.send_response(301)
            self.send_header("Location", "https://169.254.169.254/latest/meta-data")
            self.end_headers()
        elif self.path == "/loop":
            self.send_response(302)
            self.send_header("Location", "/loop")
            self.end_headers()
        elif self.path == "/big-declared":
            self.send_response(200)
            self.send_header("Content-Length", str(10_000))
            self.end_headers()
            self.wfile.write(b"x" * 10_000)
        elif self.path == "/big-chunked":
            self.send_response(200)
            self.end_headers()
            self.wfile.write(b"x" * 10_000)
        elif self.path == "/broken":
            self.send_response(503)
            self.end_headers()
        else:
            self.send_response(404)
            self.end_headers()


@pytest.fixture(scope="module")
def server():
    httpd = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    thread.start()
    yield f"http://local.test:{httpd.server_address[1]}"
    httpd.shutdown()


LOCAL = FetchPolicy(allow_private=True, allow_http=True, allow_any_port=True, max_bytes=4096, timeout=5)


def resolver(host, port):
    assert host == "local.test"
    return ["127.0.0.1"]


def test_fetch_with_etag_and_not_modified(server):
    first = fetch_source(f"{server}/source.json", policy=LOCAL, resolver=resolver)
    assert first.status == 200 and first.body == BODY and first.etag == '"v1"'
    headers = Handler.hits[-1][1]
    assert headers["Accept-Encoding"] == "identity" and "TweakdexCrawler" in headers["User-Agent"]
    second = fetch_source(f"{server}/source.json", etag=first.etag, policy=LOCAL, resolver=resolver)
    assert second.not_modified and second.body == b""


def test_redirects_are_followed_and_rechecked(server):
    result = fetch_source(f"{server}/redirect", policy=LOCAL, resolver=resolver)
    assert result.body == BODY and result.redirects == [f"{server}/source.json"]
    strict = FetchPolicy(allow_private=False, allow_http=True, allow_any_port=True)
    with pytest.raises(FetchError) as info:
        fetch_source(f"{server}/redirect-private", policy=LOCAL, resolver=resolver)
    assert info.value.code == "url_ip_literal"
    with pytest.raises(FetchError) as info:
        fetch_source(f"{server}/source.json", policy=strict, resolver=resolver)
    assert info.value.code == "url_private_address"


def test_redirect_loops_stop(server):
    with pytest.raises(FetchError) as info:
        fetch_source(f"{server}/loop", policy=LOCAL, resolver=resolver)
    assert info.value.code == "too_many_redirects"


@pytest.mark.parametrize("path", ["/big-declared", "/big-chunked"])
def test_size_cap(server, path):
    with pytest.raises(FetchError) as info:
        fetch_source(f"{server}{path}", policy=LOCAL, resolver=resolver)
    assert info.value.code == "too_large" and not info.value.transient


def test_status_codes(server):
    with pytest.raises(FetchError) as info:
        fetch_source(f"{server}/broken", policy=LOCAL, resolver=resolver)
    assert info.value.code == "http_503" and info.value.transient
    with pytest.raises(FetchError) as info:
        fetch_source(f"{server}/missing", policy=LOCAL, resolver=resolver)
    assert info.value.code == "http_404" and not info.value.transient


def test_connection_refused_is_transient():
    with pytest.raises(FetchError) as info:
        fetch_source("http://local.test:9/source.json", policy=LOCAL, resolver=resolver)
    assert info.value.transient


def test_default_policy_refuses_plain_http(server):
    with pytest.raises(FetchError) as info:
        fetch_source(f"{server}/source.json", resolver=resolver)
    assert info.value.code == "url_scheme"
