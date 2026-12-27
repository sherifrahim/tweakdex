"""Builds small synthetic IPAs and Mach-O images for tests. No real binaries are used."""

from __future__ import annotations

import io
import plistlib
import struct
import zipfile

from tweakdex_worker import macho


def tlv(tag: int, content: bytes) -> bytes:
    n = len(content)
    if n < 0x80:
        length = bytes([n])
    else:
        raw = n.to_bytes((n.bit_length() + 7) // 8, "big")
        length = bytes([0x80 | len(raw)]) + raw
    return bytes([tag]) + length + content


def der_oid(dotted: str) -> bytes:
    parts = [int(p) for p in dotted.split(".")]
    body = bytes([parts[0] * 40 + parts[1]])
    for value in parts[2:]:
        chunk = [value & 0x7F]
        value >>= 7
        while value:
            chunk.append(0x80 | (value & 0x7F))
            value >>= 7
        body += bytes(reversed(chunk))
    return tlv(0x06, body)


def der_name(**attrs: str) -> bytes:
    oids = {"cn": "2.5.4.3", "o": "2.5.4.10", "ou": "2.5.4.11"}
    rdns = b"".join(tlv(0x31, tlv(0x30, der_oid(oids[k]) + tlv(0x0C, v.encode()))) for k, v in attrs.items())
    return tlv(0x30, rdns)


def der_certificate(subject: dict, issuer: dict, not_before: str = "250101000000Z", not_after: str = "270101000000Z") -> bytes:
    algorithm = tlv(0x30, der_oid("1.2.840.113549.1.1.11") + tlv(0x05, b""))
    tbs = tlv(0x30, tlv(0xA0, tlv(0x02, b"\x02")) + tlv(0x02, b"\x01") + algorithm + der_name(**issuer)
              + tlv(0x30, tlv(0x17, not_before.encode()) + tlv(0x17, not_after.encode()))
              + der_name(**subject) + tlv(0x30, algorithm + tlv(0x03, b"\x00key")))
    return tlv(0x30, tbs + algorithm + tlv(0x03, b"\x00sig"))


def cms_signed_data(*certificates: bytes) -> bytes:
    signed = tlv(0x30, tlv(0x02, b"\x01") + tlv(0x31, b"") + tlv(0x30, der_oid("1.2.840.113549.1.7.1"))
                 + tlv(0xA0, b"".join(certificates)) + tlv(0x31, b""))
    return tlv(0x30, der_oid("1.2.840.113549.1.7.2") + tlv(0xA0, signed))


def code_signature(identifier: str, team_id: str | None, entitlements: dict | None, cms: bytes | None = None,
                   flags: int = 0) -> bytes:
    ident = identifier.encode() + b"\x00"
    team = (team_id.encode() + b"\x00") if team_id else b""
    cd_header = 52
    ident_off = cd_header
    team_off = ident_off + len(ident) if team_id else 0
    cd_len = cd_header + len(ident) + len(team)
    cd = struct.pack(
        ">IIIIIIIIIBBBBIII",
        macho.CSMAGIC_CODEDIRECTORY, cd_len, 0x20400, flags, 0, ident_off, 0, 0, 0, 32, 2, 0, 12, 0, 0, team_off,
    ) + ident + team
    blobs = [(0, cd)]
    if entitlements is not None:
        xml = plistlib.dumps(entitlements)
        blobs.append((5, struct.pack(">II", macho.CSMAGIC_EMBEDDED_ENTITLEMENTS, 8 + len(xml)) + xml))
    if cms is not None:
        blobs.append((0x10000, struct.pack(">II", macho.CSMAGIC_BLOBWRAPPER, 8 + len(cms)) + cms))
    header_len = 12 + 8 * len(blobs)
    index, body, offset = b"", b"", header_len
    for kind, blob in blobs:
        index += struct.pack(">II", kind, offset)
        body += blob
        offset += len(blob)
    return struct.pack(">III", macho.CSMAGIC_EMBEDDED_SIGNATURE, header_len + len(body), len(blobs)) + index + body


def thin_macho(
    *,
    cryptid: int | None = 0,
    dylibs: tuple[str, ...] = ("/usr/lib/libSystem.B.dylib",),
    identifier: str = "org.example.app",
    team_id: str | None = "ABCDE12345",
    entitlements: dict | None = None,
    cms: bytes | None = None,
    cd_flags: int = 0,
) -> bytes:
    commands = b""
    if cryptid is not None:
        commands += struct.pack("<IIIIII", macho.LC_ENCRYPTION_INFO_64, 24, 0x4000, 0x1000, cryptid, 0)
    for lib in dylibs:
        name = lib.encode() + b"\x00"
        size = (24 + len(name) + 7) & ~7
        commands += struct.pack("<IIIIII", macho.LC_LOAD_DYLIB, size, 24, 0, 0, 0) + name.ljust(size - 24, b"\x00")
    sig = code_signature(identifier, team_id, entitlements, cms, cd_flags)
    ncmds = (1 if cryptid is not None else 0) + len(dylibs) + 1
    header_len = 32
    sig_offset = header_len + len(commands) + 16 + 64  # leave a gap for "code"
    commands += struct.pack("<IIII", macho.LC_CODE_SIGNATURE, 16, sig_offset, len(sig))
    header = struct.pack("<IIIIIIII", macho.MH_MAGIC_64, 0x0100000C, 0, 2, ncmds, len(commands), 0, 0)
    image = header + commands
    image += b"\x00" * (sig_offset - len(image))
    return image + sig


def fat_macho(*images: tuple[int, bytes]) -> bytes:
    header = struct.pack(">II", macho.FAT_MAGIC, len(images))
    offset = 4096
    entries, body = b"", b""
    for cputype, image in images:
        entries += struct.pack(">IIIII", cputype, 0, offset + len(body), len(image), 12)
        body += image
    out = header + entries
    return out + b"\x00" * (offset - len(out)) + body


def mobileprovision(**overrides) -> bytes:
    plist = {
        "Name": "Example Ad Hoc",
        "TeamIdentifier": ["ABCDE12345"],
        "TeamName": "Example Labs",
        "ProvisionedDevices": ["00008110-000000000000001E"],
        "DeveloperCertificates": [b"\x30\x82fake-cert"],
        "Entitlements": {"application-identifier": "ABCDE12345.org.example.app", "get-task-allow": False},
    }
    plist.update(overrides)
    return b"\x30\x80CMS-PREFIX" + plistlib.dumps(plist) + b"CMS-SUFFIX\x00\x00"


def ipa(
    *,
    executable: bytes | None = None,
    info: dict | None = None,
    extra: dict[str, bytes] | None = None,
    app: str = "Example.app",
    profile: bytes | None = None,
) -> bytes:
    info_plist = {
        "CFBundleIdentifier": "org.example.app",
        "CFBundleExecutable": "Example",
        "CFBundleShortVersionString": "1.4.2",
        "CFBundleVersion": "142",
        "MinimumOSVersion": "16.0",
        "CFBundleDisplayName": "Example",
    }
    if info is not None:
        info_plist.update(info)
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr(f"Payload/{app}/", b"")
        z.writestr(f"Payload/{app}/Info.plist", plistlib.dumps(info_plist, fmt=plistlib.FMT_BINARY))
        z.writestr(f"Payload/{app}/{info_plist['CFBundleExecutable']}", executable if executable is not None else thin_macho())
        if profile is not None:
            z.writestr(f"Payload/{app}/embedded.mobileprovision", profile)
        for name, data in (extra or {}).items():
            z.writestr(name, data)
    return buffer.getvalue()
