"""AltStore-format source parsing and validation.

The document is untrusted. Everything is type-checked, length-capped and normalised. Invalid apps
are skipped with a warning instead of failing the whole source, so one bad entry does not hide
the rest. The output keeps download links apart from the metadata: links are stored as text and
never fetched, and the sanitized metadata never contains them.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any

from .errors import SourceError

MAX_APPS = 5000
MAX_VERSIONS = 25
BUNDLE_ID = re.compile(r"^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$")
VERSION = re.compile(r"^[0-9A-Za-z.\-+]{1,64}$")
BUILD = re.compile(r"^[0-9A-Za-z.\-+]{0,64}$")
MIN_OS = re.compile(r"^[0-9]+(\.[0-9]+){0,2}$")
TINT = re.compile(r"^#?[0-9A-Fa-f]{6}$")
# Some developer sources write the version with a word in front ("Build 813", "Version 1.2", "v1.2").
VERSION_PREFIX = re.compile(r"^(?:(build)|version|ver\.?|v)\s*([0-9][0-9A-Za-z.\-+]{0,63})$", re.IGNORECASE)


@dataclass
class ParsedVersion:
    version: str
    build: str
    released_at: str | None
    min_os_version: str | None
    release_notes: str | None
    size_bytes: int | None
    download_url: str | None

    def public(self) -> dict[str, Any]:
        return {
            "version": self.version,
            "build": self.build,
            "date": self.released_at,
            "min_os": self.min_os_version,
            "notes": self.release_notes,
            "size": self.size_bytes,
        }


@dataclass
class ParsedApp:
    bundle_id: str
    name: str
    developer: str | None
    subtitle: str | None
    description: str | None
    icon_url: str | None
    tint: str | None
    category: str | None
    screenshot_count: int
    entitlements: list[str]
    privacy_keys: list[str]
    versions: list[ParsedVersion]

    @property
    def latest(self) -> ParsedVersion | None:
        return self.versions[0] if self.versions else None

    def payload(self) -> dict[str, Any]:
        """Sanitized metadata for repository_apps.external_payload. Contains no download links."""
        return {
            "name": self.name,
            "developer": self.developer,
            "subtitle": self.subtitle,
            "description": self.description,
            "icon_url": self.icon_url,
            "tint": self.tint,
            "category": self.category,
            "screenshots": self.screenshot_count,
            "entitlements": self.entitlements,
            "privacy": self.privacy_keys,
            "versions": [v.public() for v in self.versions],
        }


@dataclass
class ParsedSource:
    name: str | None
    identifier: str | None
    apps: list[ParsedApp]
    warnings: list[str] = field(default_factory=list)
    skipped: int = 0


def parse_source(data: bytes) -> ParsedSource:
    try:
        doc = json.loads(data.decode("utf-8-sig"))
    except (UnicodeDecodeError, json.JSONDecodeError, RecursionError) as exc:
        raise SourceError("not_json", "the source is not valid UTF-8 JSON") from exc
    if not isinstance(doc, dict):
        raise SourceError("not_object", "the source must be a JSON object")
    raw_apps = doc.get("apps")
    if not isinstance(raw_apps, list):
        raise SourceError("no_apps", "the source has no \"apps\" list")

    source = ParsedSource(name=_text(doc.get("name"), 120), identifier=_text(doc.get("identifier"), 255), apps=[])
    if len(raw_apps) > MAX_APPS:
        source.warnings.append(f"source lists {len(raw_apps)} apps; only the first {MAX_APPS} are read")
        raw_apps = raw_apps[:MAX_APPS]

    seen: set[str] = set()
    for index, raw in enumerate(raw_apps):
        try:
            app = _parse_app(raw)
        except SourceError as exc:
            source.skipped += 1
            if len(source.warnings) < 50:
                source.warnings.append(f"app {index}: {exc.message}")
            continue
        key = app.bundle_id.lower()
        if key in seen:
            source.skipped += 1
            if len(source.warnings) < 50:
                source.warnings.append(f"app {index}: duplicate bundle ID {app.bundle_id}")
            continue
        seen.add(key)
        source.apps.append(app)
    return source


def _parse_app(raw: Any) -> ParsedApp:
    if not isinstance(raw, dict):
        raise SourceError("app_not_object", "entry is not an object")
    bundle_id = _text(raw.get("bundleIdentifier"), 255)
    if not bundle_id or not BUNDLE_ID.fullmatch(bundle_id):
        raise SourceError("app_bundle_id", "missing or invalid bundleIdentifier")
    name = _text(raw.get("name"), 200)
    if not name:
        raise SourceError("app_name", f"{bundle_id} has no name")

    versions: list[ParsedVersion] = []
    raw_versions = raw.get("versions")
    if isinstance(raw_versions, list):
        for item in raw_versions[: MAX_VERSIONS * 2]:
            version = _parse_version(item)
            if version and not any(v.version == version.version and v.build == version.build for v in versions):
                versions.append(version)
            if len(versions) >= MAX_VERSIONS:
                break
    if not versions:
        # Legacy single-version layout.
        legacy = _parse_version({
            "version": raw.get("version"),
            "buildVersion": raw.get("buildVersion"),
            "date": raw.get("versionDate"),
            "localizedDescription": raw.get("versionDescription"),
            "downloadURL": raw.get("downloadURL"),
            "size": raw.get("size"),
            "minOSVersion": raw.get("minOSVersion"),
        })
        if legacy:
            versions.append(legacy)

    screenshots = raw.get("screenshots") if raw.get("screenshots") is not None else raw.get("screenshotURLs")
    if isinstance(screenshots, dict):
        screenshot_count = sum(len(v) for v in screenshots.values() if isinstance(v, list))
    elif isinstance(screenshots, list):
        screenshot_count = len(screenshots)
    else:
        screenshot_count = 0

    permissions = raw.get("appPermissions") if isinstance(raw.get("appPermissions"), dict) else {}
    entitlements_raw = permissions.get("entitlements")
    entitlements: list[str] = []
    if isinstance(entitlements_raw, list):
        for item in entitlements_raw[:100]:
            value = item.get("name") if isinstance(item, dict) else item
            text = _text(value, 200)
            if text:
                entitlements.append(text)
    privacy_raw = permissions.get("privacy")
    privacy_keys: list[str] = []
    if isinstance(privacy_raw, dict):
        privacy_keys = [k[:100] for k in list(privacy_raw)[:50] if isinstance(k, str)]
    elif isinstance(privacy_raw, list):
        privacy_keys = [str(_text(i.get("name"), 100)) for i in privacy_raw[:50] if isinstance(i, dict) and _text(i.get("name"), 100)]

    tint = _text(raw.get("tintColor"), 7)
    return ParsedApp(
        bundle_id=bundle_id,
        name=name,
        developer=_text(raw.get("developerName"), 120),
        subtitle=_text(raw.get("subtitle"), 160),
        description=_text(raw.get("localizedDescription"), 4000),
        icon_url=_https(raw.get("iconURL")),
        tint=("#" + tint.lstrip("#").lower()) if tint and TINT.fullmatch(tint) else None,
        category=_text(raw.get("category"), 40),
        screenshot_count=screenshot_count,
        entitlements=sorted(set(entitlements)),
        privacy_keys=sorted(set(privacy_keys)),
        versions=versions,
    )


def _parse_version(raw: Any) -> ParsedVersion | None:
    if not isinstance(raw, dict):
        return None
    version = _text(raw.get("version"), 64)
    build = _text(raw.get("buildVersion"), 64) or ""
    if not BUILD.fullmatch(build):
        build = ""
    prefixed = VERSION_PREFIX.fullmatch(version) if version else None
    if prefixed:
        version = prefixed.group(2)
        # "Build 813" names a build number: keep it as the build too when the source gave none.
        if prefixed.group(1) and not build:
            build = version
    if not version or not VERSION.fullmatch(version):
        return None
    min_os = _text(raw.get("minOSVersion"), 16)
    size = raw.get("size")
    return ParsedVersion(
        version=version,
        build=build,
        released_at=_date(raw.get("date")),
        min_os_version=min_os if min_os and MIN_OS.fullmatch(min_os) else None,
        release_notes=_text(raw.get("localizedDescription"), 4000),
        size_bytes=size if isinstance(size, int) and not isinstance(size, bool) and 0 < size <= 2**32 else None,
        download_url=_https(raw.get("downloadURL")),
    )


def _text(value: Any, limit: int) -> str | None:
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        value = str(value)
    if not isinstance(value, str):
        return None
    # Drop control characters except newlines and tabs.
    cleaned = "".join(ch for ch in value if ch in "\n\t" or (ord(ch) >= 32 and ord(ch) != 127)).strip()
    return cleaned[:limit] or None


def _https(value: Any) -> str | None:
    text = _text(value, 2048)
    if not text or not text.lower().startswith("https://") or any(c.isspace() for c in text):
        return None
    return text


def _date(value: Any) -> str | None:
    text = _text(value, 40)
    if not text:
        return None
    try:
        parsed = datetime.fromisoformat(text.replace("Z", "+00:00"))
    except ValueError:
        return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    if not (2007 <= parsed.year <= 2100):
        return None
    return parsed.astimezone(timezone.utc).isoformat()
