import json
import time

import pytest

from tweakdex_worker.altstore import parse_source
from tweakdex_worker.errors import SourceError

from sources import app, source


def test_parses_versions_and_sanitizes_payload():
    parsed = parse_source(source(app("org.example.notes", versions=3)))
    assert parsed.name == "Test Source" and parsed.skipped == 0
    notes = parsed.apps[0]
    assert notes.bundle_id == "org.example.notes"
    assert [v.version for v in notes.versions] == ["1.3.0", "1.2.0", "1.1.0"]
    assert notes.latest.download_url == "https://downloads.example.org/org.example.notes-3.ipa"
    assert notes.latest.released_at == "2026-12-13T10:00:00+00:00"
    assert notes.tint == "#4f46e5" and notes.screenshot_count == 2
    assert notes.privacy_keys == ["NSCameraUsageDescription"]
    payload = json.dumps(notes.payload())
    # Download links never reach the public payload.
    assert "downloads.example.org" not in payload and "downloadURL" not in payload


def test_legacy_single_version_layout():
    legacy = {"name": "Old", "bundleIdentifier": "org.example.old", "version": "2.0", "versionDate": "2025-01-02",
              "downloadURL": "https://dl.example.org/old.ipa", "size": 10}
    parsed = parse_source(source(legacy))
    assert parsed.apps[0].latest.version == "2.0"
    assert parsed.apps[0].latest.released_at.startswith("2025-01-02")


def test_bad_entries_are_skipped_not_fatal():
    entries = [
        app("org.example.good"),
        "not an object",
        {"name": "No bundle"},
        {"bundleIdentifier": "bad bundle id", "name": "Bad"},
        {"bundleIdentifier": "org.example.noname"},
        app("org.example.good", name="Duplicate"),
        app("ORG.EXAMPLE.GOOD", name="Duplicate in another case"),
    ]
    parsed = parse_source(source(*entries))
    assert [a.name for a in parsed.apps] == ["Good"]
    assert parsed.skipped == 6 and len(parsed.warnings) == 6


def test_field_hardening():
    hostile = app("org.example.hostile", versions=1)
    hostile["name"] = "  Evil\x00\x1b[31m name  "
    hostile["iconURL"] = "javascript:alert(1)"
    hostile["tintColor"] = "red; background:url(x)"
    hostile["localizedDescription"] = "x" * 100_000
    hostile["versions"][0]["downloadURL"] = "http://plain.example.org/a.ipa"
    hostile["versions"][0]["version"] = "1.0; drop table"
    hostile["versions"].append({"version": "2.0", "buildVersion": "../../etc", "minOSVersion": "sixteen",
                                "size": -5, "date": "0001-01-01", "downloadURL": "https://ok.example/a b.ipa"})
    parsed = parse_source(source(hostile))
    a = parsed.apps[0]
    assert a.name == "Evil[31m name"
    assert a.icon_url is None and a.tint is None and len(a.description) == 4000
    assert [v.version for v in a.versions] == ["2.0"]
    v = a.versions[0]
    assert v.build == "" and v.min_os_version is None and v.size_bytes is None and v.released_at is None
    assert v.download_url is None


@pytest.mark.parametrize("data,code", [
    (b"\xff\xfe", "not_json"),
    (b"not json", "not_json"),
    (b"[]", "not_object"),
    (b'{"name": "x"}', "no_apps"),
    (b'{"apps": {}}', "no_apps"),
    (b"[" * 100_000 + b"]" * 100_000, "not_json"),
])
def test_document_errors(data, code):
    with pytest.raises(SourceError) as info:
        parse_source(data)
    assert info.value.code == code and not info.value.transient


def test_thousand_app_source_parses_quickly():
    data = source(*[app(f"org.example.app{i}", versions=5) for i in range(1000)])
    started = time.monotonic()
    parsed = parse_source(data)
    assert len(parsed.apps) == 1000
    assert time.monotonic() - started < 3


@pytest.mark.parametrize(
    ("raw_version", "raw_build", "version", "build"),
    [
        ("Build 813", None, "813", "813"),  # iSH writes its version this way
        ("build 813", "813", "813", "813"),
        ("Version 1.2", "40", "1.2", "40"),
        ("v2.0.1", None, "2.0.1", ""),
        ("1.4.0", "9", "1.4.0", "9"),
    ],
)
def test_version_word_prefixes_are_normalised(raw_version, raw_build, version, build):
    entry = {"version": raw_version, "date": "2026-01-01", "downloadURL": "https://dl.example.org/a.ipa"}
    if raw_build is not None:
        entry["buildVersion"] = raw_build
    raw = {"name": "X", "bundleIdentifier": "org.example.x", "versions": [entry]}
    parsed = parse_source(source(raw))
    assert [(v.version, v.build) for v in parsed.apps[0].versions] == [(version, build)]


@pytest.mark.parametrize("raw_version", ["Build banana", "Release 1 2", "v 1 2"])
def test_unparseable_versions_are_still_dropped(raw_version):
    raw = {"name": "X", "bundleIdentifier": "org.example.x",
           "versions": [{"version": raw_version, "downloadURL": "https://dl.example.org/a.ipa"}]}
    parsed = parse_source(source(raw))
    assert all(v.version != raw_version for app_ in parsed.apps for v in app_.versions)
