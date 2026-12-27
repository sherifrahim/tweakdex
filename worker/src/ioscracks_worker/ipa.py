"""Static IPA inspection.

The archive is read in place. Members are opened by name and read into memory with hard caps,
so archive-supplied paths never touch the filesystem and path traversal cannot occur.
"""

from __future__ import annotations

import plistlib
import posixpath
import re
import zipfile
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


DEFAULT_LIMITS = Limits()
APP_DIR = re.compile(r"^Payload/([^/]+\.app)/$")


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
    notes: list[str] = field(default_factory=list)

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


def inspect_ipa(source: str | BinaryIO, limits: Limits = DEFAULT_LIMITS) -> Inspection:
    try:
        archive = zipfile.ZipFile(source)
    except zipfile.BadZipFile as exc:
        raise InspectionError("not_zip", "package is not a valid zip archive") from exc
    with archive:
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

        notes = []
        if primary.team_id is None:
            notes.append("code signature has no team identifier")
        if profile and profile.team_ids and primary.team_id and primary.team_id not in profile.team_ids:
            notes.append("signature team does not match the provisioning profile")

        return Inspection(
            bundle_id=bundle_id,
            version=_str(info_plist.get("CFBundleShortVersionString")),
            build=_str(info_plist.get("CFBundleVersion")),
            min_os_version=_str(info_plist.get("MinimumOSVersion")),
            display_name=_str(info_plist.get("CFBundleDisplayName")) or _str(info_plist.get("CFBundleName")),
            executable=executable,
            team_id=primary.team_id,
            signing_identity=primary.identifier,
            is_encrypted=any(s.encrypted for s in slices),
            architectures=[s.arch for s in slices],
            entitlements=primary.entitlements,
            provisioning=profile.to_dict() if profile else None,
            linked_libraries=primary.dylibs,
            embedded_frameworks=frameworks,
            app_store_residue=residue,
            entry_count=len(infos),
            uncompressed_bytes=sum(i.file_size for i in infos),
            notes=notes,
        )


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
