"""Bounds-checked, read-only Mach-O parsing.

Reads headers, load commands and the code signature blob. Nothing here maps, loads or runs code.
Every offset taken from the file is checked against the buffer before use.
"""

from __future__ import annotations

import plistlib
import struct
from dataclasses import dataclass, field
from typing import Any

from . import der
from .errors import InspectionError

MH_MAGIC = 0xFEEDFACE
MH_MAGIC_64 = 0xFEEDFACF
FAT_MAGIC = 0xCAFEBABE
FAT_MAGIC_64 = 0xCAFEBABF

LC_REQ_DYLD = 0x80000000
LC_LOAD_DYLIB = 0x0C
LC_LOAD_WEAK_DYLIB = 0x18 | LC_REQ_DYLD
LC_REEXPORT_DYLIB = 0x1F | LC_REQ_DYLD
LC_LAZY_LOAD_DYLIB = 0x20
LC_CODE_SIGNATURE = 0x1D
LC_ENCRYPTION_INFO = 0x21
LC_ENCRYPTION_INFO_64 = 0x2C

CSMAGIC_EMBEDDED_SIGNATURE = 0xFADE0CC0
CSMAGIC_CODEDIRECTORY = 0xFADE0C02
CSMAGIC_EMBEDDED_ENTITLEMENTS = 0xFADE7171
CSMAGIC_EMBEDDED_DER_ENTITLEMENTS = 0xFADE7172
CSMAGIC_BLOBWRAPPER = 0xFADE0B01

CS_ADHOC = 0x2
CS_HARD = 0x100
CS_KILL = 0x200
CS_RUNTIME = 0x10000
CS_LINKER_SIGNED = 0x20000
FLAG_NAMES = {CS_ADHOC: "adhoc", CS_HARD: "hard", CS_KILL: "kill", CS_RUNTIME: "runtime", CS_LINKER_SIGNED: "linker-signed"}
HASH_TYPES = {1: "sha1", 2: "sha256", 3: "sha256-truncated", 4: "sha384"}

CPU_TYPES = {7: "x86", 0x01000007: "x86_64", 12: "arm", 0x0100000C: "arm64", 0x0200000C: "arm64_32"}

MAX_LOAD_COMMANDS = 4096
MAX_SIGNATURE_BYTES = 8 * 1024 * 1024
MAX_ENTITLEMENTS_BYTES = 1024 * 1024


@dataclass
class SliceInfo:
    arch: str
    encrypted: bool | None = None
    crypt_id: int | None = None
    dylibs: list[str] = field(default_factory=list)
    signature_offset: int | None = None
    signature_size: int | None = None
    identifier: str | None = None
    team_id: str | None = None
    entitlements: dict[str, Any] | None = None
    has_der_entitlements: bool = False
    has_cms_signature: bool = False
    code_directory_count: int = 0
    cd_version: int | None = None
    cd_flags: int | None = None
    hash_types: list[str] = field(default_factory=list)
    signers: list[dict[str, Any]] | None = None
    signature_notes: list[str] = field(default_factory=list)

    @property
    def signature_kind(self) -> str:
        if self.signature_offset is None:
            return "unsigned"
        if self.cd_flags is not None and self.cd_flags & CS_ADHOC:
            return "adhoc"
        return "certificate" if self.has_cms_signature else "adhoc"

    def signing_summary(self) -> dict[str, Any]:
        return {
            "kind": self.signature_kind,
            "code_directories": self.code_directory_count,
            "code_directory_version": hex(self.cd_version) if self.cd_version is not None else None,
            "flags": _flag_names(self.cd_flags or 0),
            "hash_types": self.hash_types,
            "der_entitlements": self.has_der_entitlements,
            "certificates": self.signers or [],
            "notes": self.signature_notes,
        }


def _u32(data: bytes, offset: int, big: bool = False) -> int:
    if offset < 0 or offset + 4 > len(data):
        raise InspectionError("macho_truncated", "Mach-O data ends early")
    return struct.unpack_from(">I" if big else "<I", data, offset)[0]


def _cstring(data: bytes, offset: int, limit: int = 1024) -> str:
    if offset < 0 or offset >= len(data):
        raise InspectionError("macho_truncated", "string offset out of range")
    end = data.find(b"\x00", offset, min(len(data), offset + limit))
    if end == -1:
        raise InspectionError("macho_malformed", "unterminated string")
    return data[offset:end].decode("utf-8", errors="replace")


def slice_offsets(header: bytes) -> list[tuple[int, int, str | None]]:
    """Returns (offset, size, arch) for each architecture slice. Size 0 means 'until end of file'."""
    magic_be = _u32(header, 0, big=True)
    if magic_be in (FAT_MAGIC, FAT_MAGIC_64):
        count = _u32(header, 4, big=True)
        if count == 0 or count > 16:
            raise InspectionError("macho_malformed", "implausible number of architectures")
        entry = 20 if magic_be == FAT_MAGIC else 32
        slices = []
        for i in range(count):
            base = 8 + i * entry
            cputype = _u32(header, base, big=True)
            if magic_be == FAT_MAGIC:
                offset, size = _u32(header, base + 8, True), _u32(header, base + 12, True)
            else:
                if base + 24 > len(header):
                    raise InspectionError("macho_truncated", "fat header ends early")
                offset, size = struct.unpack_from(">QQ", header, base + 8)
            slices.append((offset, size, CPU_TYPES.get(cputype, hex(cputype))))
        return slices
    magic_le = _u32(header, 0)
    if magic_le in (MH_MAGIC, MH_MAGIC_64):
        return [(0, 0, None)]
    raise InspectionError("not_macho", "main executable is not a Mach-O binary")


def parse_slice(data: bytes, arch_hint: str | None = None) -> SliceInfo:
    """Parses one thin Mach-O image held in `data` (header through load commands at least)."""
    magic = _u32(data, 0)
    if magic not in (MH_MAGIC, MH_MAGIC_64):
        raise InspectionError("not_macho", "slice is not a little-endian Mach-O image")
    is64 = magic == MH_MAGIC_64
    cputype = _u32(data, 4)
    ncmds = _u32(data, 16)
    sizeofcmds = _u32(data, 20)
    header_size = 32 if is64 else 28
    if ncmds > MAX_LOAD_COMMANDS or header_size + sizeofcmds > len(data):
        raise InspectionError("macho_malformed", "load commands exceed the image")

    info = SliceInfo(arch=arch_hint or CPU_TYPES.get(cputype, hex(cputype)))
    offset = header_size
    end = header_size + sizeofcmds
    for _ in range(ncmds):
        if offset + 8 > end:
            raise InspectionError("macho_malformed", "load command outside the command area")
        cmd = _u32(data, offset)
        cmdsize = _u32(data, offset + 4)
        if cmdsize < 8 or offset + cmdsize > end:
            raise InspectionError("macho_malformed", "invalid load command size")
        if cmd in (LC_ENCRYPTION_INFO, LC_ENCRYPTION_INFO_64):
            info.crypt_id = _u32(data, offset + 16)
            info.encrypted = info.crypt_id != 0
        elif cmd in (LC_LOAD_DYLIB, LC_LOAD_WEAK_DYLIB, LC_REEXPORT_DYLIB, LC_LAZY_LOAD_DYLIB):
            name_offset = _u32(data, offset + 8)
            if 24 <= name_offset < cmdsize:
                info.dylibs.append(_cstring(data, offset + name_offset, cmdsize - name_offset))
        elif cmd == LC_CODE_SIGNATURE:
            info.signature_offset = _u32(data, offset + 8)
            info.signature_size = _u32(data, offset + 12)
        offset += cmdsize
    if info.encrypted is None:
        # No encryption command at all means the image is not FairPlay protected.
        info.encrypted = False
    return info


def parse_code_signature(blob: bytes, info: SliceInfo) -> None:
    """Fills identifier, team ID and entitlements from an embedded signature superblob (big-endian)."""
    if len(blob) > MAX_SIGNATURE_BYTES:
        raise InspectionError("signature_too_large", "code signature exceeds size limit")
    if len(blob) < 12 or _u32(blob, 0, True) != CSMAGIC_EMBEDDED_SIGNATURE:
        raise InspectionError("signature_malformed", "code signature superblob not found")
    length = _u32(blob, 4, True)
    count = _u32(blob, 8, True)
    if length > len(blob) or count > 64:
        raise InspectionError("signature_malformed", "invalid superblob header")
    for i in range(count):
        _type = _u32(blob, 12 + i * 8, True)
        sub = _u32(blob, 16 + i * 8, True)
        if sub + 8 > length:
            raise InspectionError("signature_malformed", "blob offset out of range")
        magic = _u32(blob, sub, True)
        sub_len = _u32(blob, sub + 4, True)
        if sub_len < 8 or sub + sub_len > length:
            raise InspectionError("signature_malformed", "blob length out of range")
        body = blob[sub : sub + sub_len]
        if magic == CSMAGIC_CODEDIRECTORY:
            info.code_directory_count += 1
            _parse_code_directory(body, info)
        elif magic == CSMAGIC_EMBEDDED_DER_ENTITLEMENTS:
            info.has_der_entitlements = True
        elif magic == CSMAGIC_EMBEDDED_ENTITLEMENTS and info.entitlements is None:
            raw = body[8:]
            if len(raw) > MAX_ENTITLEMENTS_BYTES:
                raise InspectionError("entitlements_too_large", "entitlements exceed size limit")
            try:
                parsed = plistlib.loads(raw)
            except Exception as exc:  # plistlib raises several exception types
                raise InspectionError("entitlements_malformed", "entitlements are not a valid plist") from exc
            if not isinstance(parsed, dict):
                raise InspectionError("entitlements_malformed", "entitlements are not a dictionary")
            info.entitlements = _json_safe(parsed)
        elif magic == CSMAGIC_BLOBWRAPPER:
            info.has_cms_signature = len(body) > 8
            if info.has_cms_signature:
                try:
                    info.signers = [c.to_dict() for c in der.cms_certificates(body[8:])]
                except InspectionError as exc:
                    # An unreadable CMS blob is worth a reviewer's attention but is not malformed packaging.
                    info.signature_notes.append(f"cms_unreadable: {exc.message}")


def _parse_code_directory(cd: bytes, info: SliceInfo) -> None:
    version = _u32(cd, 8, True)
    flags = _u32(cd, 12, True)
    ident_offset = _u32(cd, 20, True)
    if len(cd) < 40:
        raise InspectionError("signature_malformed", "code directory is too short")
    hash_type = HASH_TYPES.get(cd[37], f"unknown-{cd[37]}")
    if hash_type not in info.hash_types:
        info.hash_types.append(hash_type)
    if info.cd_version is None:
        info.cd_version = version
        info.cd_flags = flags
    if info.identifier is None:
        info.identifier = _cstring(cd, ident_offset, 256)
    if version >= 0x20200 and len(cd) >= 52:
        team_offset = _u32(cd, 48, True)
        if team_offset:
            info.team_id = _cstring(cd, team_offset, 32) or None


def _flag_names(flags: int) -> list[str]:
    return [name for bit, name in FLAG_NAMES.items() if flags & bit]


def _json_safe(value: Any) -> Any:
    """Converts plist values (bytes, datetimes) into JSON-compatible values."""
    if isinstance(value, dict):
        return {str(k): _json_safe(v) for k, v in value.items()}
    if isinstance(value, list):
        return [_json_safe(v) for v in value]
    if isinstance(value, bytes):
        return {"$bytes": len(value)}
    if hasattr(value, "isoformat"):
        return value.isoformat()
    return value
