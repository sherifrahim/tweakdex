"""Static IPA inspection.

The archive is read in place. Members are opened by name and read into memory with hard caps,
so archive-supplied paths never touch the filesystem and path traversal cannot occur.
"""

from __future__ import annotations

import plistlib
import posixpath
import re
import struct
import zipfile
import zlib
from dataclasses import asdict, dataclass, field
from typing import Any, BinaryIO

from . import macho
from .errors import InspectionError
from .provisioning import ProfileSummary, parse_mobileprovision


@dataclass(frozen=True)
class Limits:
    max_entries: int = 50_000
    max_total_uncompressed: int = 4 * 1024**3
    max_ratio: int = 200
    max_plist_bytes: int = 2 * 1024 * 1024
    max_profile_bytes: int = 1024 * 1024
    max_executable_bytes: int = 512 * 1024**2
    max_header_bytes: int = 4 * 1024 * 1024
    max_nested_bundles: int = 32


DEFAULT_LIMITS = Limits()
APP_DIR = re.compile(r"^Payload/([^/]+\.app)/$")
NESTED_ROOTS = ("PlugIns/", "Extensions/", "Watch/", "AppClips/")
# Errors the standard library raises for damaged archives or members. Anything else is a bug.
_CORRUPT = (zipfile.BadZipFile, zlib.error, EOFError, NotImplementedError, struct.error, ValueError, OSError,
            UnicodeDecodeError, OverflowError)


@dataclass
class Inspection:
    bundle_id: str
    version: str | None
    build: str | None
    min_os_version: str | None
    display_name: str | None
    executable: str
    team_id: str | None
    signing_identity: str | None
    is_encrypted: bool
    architectures: list[str]
    entitlements: dict[str, Any] | None
    provisioning: dict[str, Any] | None
    linked_libraries: list[str]
    embedded_frameworks: list[str]
    app_store_residue: list[str]
    entry_count: int
    uncompressed_bytes: int
    signing: dict[str, Any] = field(default_factory=dict)
    nested_bundles: list[dict[str, Any]] = field(default_factory=list)
    url_schemes: list[str] = field(default_factory=list)
    device_families: list[str] = field(default_factory=list)
    required_capabilities: list[str] = field(default_factory=list)
    usage_descriptions: list[str] = field(default_factory=list)
    notes: list[str] = field(default_factory=list)

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


def inspect_ipa(source: str | BinaryIO, limits: Limits = DEFAULT_LIMITS) -> Inspection:
    """Reads an IPA without executing anything. Raises InspectionError for every malformed input."""
    try:
        archive = zipfile.ZipFile(source)
    except _CORRUPT as exc:
        raise InspectionError("not_zip", "package is not a valid zip archive") from exc
    try:
        with archive:
            return _inspect(archive, limits)
    except InspectionError:
        raise
    except RecursionError as exc:
        raise InspectionError("too_deep", "a document in the package is nested too deeply") from exc
    except _CORRUPT as exc:
        raise InspectionError("archive_corrupt", "the archive or one of its members is damaged") from exc


def _inspect(archive: zipfile.ZipFile, limits: Limits) -> Inspection:
    infos = archive.infolist()
    _check_archive(infos, limits)
    names = {i.filename for i in infos}
    app_dir = _find_app_dir(names)

    info_plist = _read_plist(archive, f"{app_dir}Info.plist", limits.max_plist_bytes)
    bundle_id = _str(info_plist.get("CFBundleIdentifier"))
    executable = _str(info_plist.get("CFBundleExecutable"))
    if not bundle_id or not re.fullmatch(r"[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+", bundle_id):
        raise InspectionError("bad_bundle_id", "Info.plist has no valid CFBundleIdentifier")
    if not executable or "/" in executable or executable in (".", ".."):
        raise InspectionError("bad_executable", "Info.plist has no valid CFBundleExecutable")

    profile: ProfileSummary | None = None
    profile_name = f"{app_dir}embedded.mobileprovision"
    if profile_name in names:
        profile = parse_mobileprovision(_read_member(archive, profile_name, limits.max_profile_bytes))

    slices = _inspect_executable(archive, f"{app_dir}{executable}", limits)
    primary = next((s for s in slices if s.arch == "arm64"), slices[0])

    residue = sorted(
        n for n in names
        if n == "iTunesMetadata.plist"
        or n.startswith(f"{app_dir}SC_Info/")
        or n == "META-INF/com.apple.ZipMetadata.plist"
    )
    frameworks = sorted({
        posixpath.basename(n.rstrip("/"))
        for n in names
        if n.startswith(f"{app_dir}Frameworks/")
        and n.count("/") == app_dir.count("/") + 1
        and (n.endswith(".dylib") or n.endswith(".framework/"))
    })

    nested = _nested_bundles(archive, names, app_dir, limits)

    notes = []
    if primary.team_id is None:
        notes.append("code signature has no team identifier")
    if profile and profile.team_ids and primary.team_id and primary.team_id not in profile.team_ids:
        notes.append("signature team does not match the provisioning profile")
    leaf = (primary.signers or [None])[0]
    if leaf and primary.team_id and leaf.get("subject_ou") and leaf["subject_ou"] != primary.team_id:
        notes.append("signing certificate team does not match the code directory team")
    for bundle in nested:
        if bundle["bundle_id"] and not bundle["bundle_id"].startswith(bundle_id + "."):
            notes.append(f"nested bundle {bundle['path']} has an unrelated bundle ID")

    return Inspection(
        bundle_id=bundle_id,
        version=_str(info_plist.get("CFBundleShortVersionString")),
        build=_str(info_plist.get("CFBundleVersion")),
        min_os_version=_str(info_plist.get("MinimumOSVersion")),
        display_name=_str(info_plist.get("CFBundleDisplayName")) or _str(info_plist.get("CFBundleName")),
        executable=executable,
        team_id=primary.team_id,
        signing_identity=primary.identifier,
        is_encrypted=any(s.encrypted for s in slices) or any(b["encrypted"] for b in nested),
        architectures=[s.arch for s in slices],
        entitlements=primary.entitlements,
        provisioning=profile.to_dict() if profile else None,
        linked_libraries=primary.dylibs,
        embedded_frameworks=frameworks,
        app_store_residue=residue,
        entry_count=len(infos),
        uncompressed_bytes=sum(i.file_size for i in infos),
        signing=primary.signing_summary(),
        nested_bundles=nested,
        url_schemes=_url_schemes(info_plist),
        device_families=_device_families(info_plist),
        required_capabilities=_string_list(info_plist.get("UIRequiredDeviceCapabilities"), 40),
        usage_descriptions=sorted(k for k in info_plist if isinstance(k, str) and k.startswith("NS")
                                  and k.endswith("UsageDescription"))[:60],
        notes=notes,
    )


def _nested_bundles(archive: zipfile.ZipFile, names: set[str], app_dir: str, limits: Limits) -> list[dict[str, Any]]:
    """App extensions, watch apps and app clips. Each executable is checked for FairPlay encryption."""
    found: set[str] = set()
    for name in names:
        if not name.startswith(app_dir):
            continue
        rest = name[len(app_dir):]
        for root in NESTED_ROOTS:
            if rest.startswith(root):
                part = rest[len(root):].split("/", 1)[0]
                if part.endswith((".appex", ".app")):
                    found.add(f"{app_dir}{root}{part}/")
    bundles = []
    for path in sorted(found)[: limits.max_nested_bundles]:
        entry: dict[str, Any] = {"path": path[len(app_dir):].rstrip("/"), "bundle_id": None, "encrypted": False}
        if f"{path}Info.plist" in names:
            plist = _read_plist(archive, f"{path}Info.plist", limits.max_plist_bytes)
            entry["bundle_id"] = _str(plist.get("CFBundleIdentifier"))
            extension = plist.get("NSExtension")
            if isinstance(extension, dict):
                entry["extension_point"] = _str(extension.get("NSExtensionPointIdentifier"))
            executable = _str(plist.get("CFBundleExecutable"))
            if executable and "/" not in executable and f"{path}{executable}" in names:
                slices = _inspect_executable(archive, f"{path}{executable}", limits)
                entry["encrypted"] = any(s.encrypted for s in slices)
        bundles.append(entry)
    return bundles


def _string_list(value: Any, limit: int) -> list[str]:
    if isinstance(value, dict):
        return sorted(str(k)[:80] for k, v in value.items() if v is True)[:limit]
    if isinstance(value, list):
        return [str(v)[:80] for v in value if isinstance(v, str)][:limit]
    return []


def _url_schemes(info: dict[str, Any]) -> list[str]:
    out: list[str] = []
    types = info.get("CFBundleURLTypes")
    if isinstance(types, list):
        for item in types[:20]:
            if isinstance(item, dict):
                out.extend(_string_list(item.get("CFBundleURLSchemes"), 10))
    return sorted(set(out))[:40]


def _device_families(info: dict[str, Any]) -> list[str]:
    names = {1: "iphone", 2: "ipad", 3: "tv", 4: "watch", 6: "carplay", 7: "vision"}
    value = info.get("UIDeviceFamily")
    if isinstance(value, int) and not isinstance(value, bool):
        value = [value]
    if not isinstance(value, list):
        return []
    return sorted({names.get(v, str(v)) for v in value if isinstance(v, int) and not isinstance(v, bool)})


def _check_archive(infos: list[zipfile.ZipInfo], limits: Limits) -> None:
    if len(infos) > limits.max_entries:
        raise InspectionError("too_many_entries", "archive has too many entries")
    total = 0
    for info in infos:
        if info.flag_bits & 0x1:
            raise InspectionError("encrypted_zip", "archive contains password-protected entries")
        total += info.file_size
        if total > limits.max_total_uncompressed:
            raise InspectionError("too_large", "archive expands beyond the size limit")
        if info.compress_size and info.file_size / info.compress_size > limits.max_ratio and info.file_size > 1024 * 1024:
            raise InspectionError("compression_ratio", "archive entry has a suspicious compression ratio")


def _find_app_dir(names: set[str]) -> str:
    apps = set()
    for name in names:
        parts = name.split("/")
        if len(parts) >= 3 and parts[0] == "Payload" and parts[1].endswith(".app"):
            apps.add(f"Payload/{parts[1]}/")
    if not apps:
        raise InspectionError("no_app_bundle", "Payload/ does not contain an .app bundle")
    if len(apps) > 1:
        raise InspectionError("multiple_app_bundles", "Payload/ contains more than one .app bundle")
    return apps.pop()


def _read_member(archive: zipfile.ZipFile, name: str, cap: int) -> bytes:
    try:
        info = archive.getinfo(name)
    except KeyError as exc:
        raise InspectionError("missing_member", f"{posixpath.basename(name)} is missing") from exc
    if info.file_size > cap:
        raise InspectionError("member_too_large", f"{posixpath.basename(name)} exceeds size limit")
    with archive.open(info) as handle:
        data = handle.read(cap + 1)
    if len(data) > cap:
        raise InspectionError("member_too_large", f"{posixpath.basename(name)} exceeds size limit")
    return data


def _read_plist(archive: zipfile.ZipFile, name: str, cap: int) -> dict[str, Any]:
    data = _read_member(archive, name, cap)
    try:
        value = plistlib.loads(data)
    except Exception as exc:
        raise InspectionError("plist_malformed", f"{posixpath.basename(name)} is not a valid plist") from exc
    if not isinstance(value, dict):
        raise InspectionError("plist_malformed", f"{posixpath.basename(name)} is not a dictionary")
    return value


def _inspect_executable(archive: zipfile.ZipFile, name: str, limits: Limits) -> list[macho.SliceInfo]:
    # Executables are small enough to read whole under the cap; this keeps slice parsing simple and
    # bounded. Reading is the only operation performed on the bytes.
    data = _read_member(archive, name, limits.max_executable_bytes)
    results = []
    for offset, size, arch in macho.slice_offsets(data[:4096]):
        end = len(data) if size == 0 else offset + size
        if offset >= len(data) or end > len(data):
            raise InspectionError("macho_truncated", "architecture slice extends beyond the file")
        image = data[offset:end]
        info = macho.parse_slice(image[: limits.max_header_bytes], arch)
        if info.signature_offset is not None and info.signature_size:
            sig_end = info.signature_offset + info.signature_size
            if sig_end > len(image):
                raise InspectionError("signature_truncated", "code signature extends beyond the image")
            macho.parse_code_signature(image[info.signature_offset : sig_end], info)
        results.append(info)
    return results


def _str(value: Any) -> str | None:
    if isinstance(value, str):
        value = value.strip()
        return value[:255] or None
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        return str(value)
    return None
