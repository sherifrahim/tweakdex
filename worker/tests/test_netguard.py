import pytest

from tweakdex_worker.errors import FetchError
from tweakdex_worker.netguard import check_url, is_public_address, resolve_target


@pytest.mark.parametrize("address", ["8.8.8.8", "1.1.1.1", "2606:4700:4700::1111", "151.101.1.69"])
def test_public_addresses(address):
    assert is_public_address(address)


@pytest.mark.parametrize("address", [
    "127.0.0.1", "10.1.2.3", "172.16.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0",
    "224.0.0.1", "255.255.255.255", "198.18.0.1", "192.0.2.10", "::1", "fe80::1", "fc00::1", "::ffff:127.0.0.1",
    "::ffff:10.0.0.1", "64:ff9b::a00:1", "2002:a00:1::", "not-an-ip",
])
def test_non_public_addresses(address):
    assert not is_public_address(address)


@pytest.mark.parametrize("url,code", [
    ("http://example.org/a.json", "url_scheme"),
    ("ftp://example.org/a.json", "url_scheme"),
    ("https://user:pw@example.org/a.json", "url_credentials"),
    ("https://example.org:8443/a.json", "url_port"),
    ("https://127.0.0.1/a.json", "url_ip_literal"),
    ("https://[::1]/a.json", "url_ip_literal"),
    ("https://localhost/a.json", "url_private_host"),
    ("https://metadata.internal/a.json", "url_private_host"),
    ("https://printer.local/a.json", "url_private_host"),
    ("https://intranet/a.json", "url_private_host"),
    ("https:///a.json", "url_invalid"),
    ("https://example.org:99999/a.json", "url_invalid"),
])
def test_rejected_urls(url, code):
    with pytest.raises(FetchError) as info:
        check_url(url)
    assert info.value.code == code


def test_accepted_url_keeps_query():
    assert check_url("https://Example.org./apps.json?v=2") == ("https", "example.org", 443, "/apps.json?v=2")


def test_every_resolved_address_must_be_public():
    with pytest.raises(FetchError) as info:
        resolve_target("https://rebind.example/a.json", lambda host, port: ["93.184.216.34", "10.0.0.7"])
    assert info.value.code == "url_private_address"
    target = resolve_target("https://ok.example/a.json", lambda host, port: ["93.184.216.34"])
    assert target.addresses == ("93.184.216.34",) and target.path == "/a.json"


def test_no_addresses_is_transient():
    with pytest.raises(FetchError) as info:
        resolve_target("https://gone.example/a.json", lambda host, port: [])
    assert info.value.transient
