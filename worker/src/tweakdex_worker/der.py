"""A small, bounds-checked DER reader for the CMS signature inside a code signature.

It extracts what staff need to judge who signed a package: each certificate's subject and issuer
common name, organisational unit (the Apple team ID) and organisation, and its validity window.
Nothing is verified cryptographically, so the result is evidence to review, never proof.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass
from datetime import datetime, timezone
from typing import Any

from .errors import InspectionError

MAX_DEPTH = 32
MAX_CERTIFICATES = 8

OID_SIGNED_DATA = "1.2.840.113549.1.7.2"
OID_CN = "2.5.4.3"
OID_O = "2.5.4.10"
OID_OU = "2.5.4.11"


@dataclass
class CertificateSummary:
    subject_cn: str | None
    subject_ou: str | None
    subject_o: str | None
    issuer_cn: str | None
    not_before: str | None
    not_after: str | None

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass(frozen=True)
class Node:
    tag: int
    start: int  # offset of the content
    end: int  # offset just past the content

    @property
    def constructed(self) -> bool:
        return bool(self.tag & 0x20)


def read_node(data: bytes, offset: int, limit: int | None = None) -> Node:
    limit = len(data) if limit is None else limit
    if offset + 2 > limit:
        raise InspectionError("der_truncated", "DER element ends early")
    tag = data[offset]
    if tag & 0x1F == 0x1F:
        raise InspectionError("der_unsupported", "multi-byte DER tags are not used in CMS signatures")
    first = data[offset + 1]
    pos = offset + 2
    if first < 0x80:
        length = first
    elif first == 0x80:
        raise InspectionError("der_indefinite", "indefinite lengths are not DER")
    else:
        count = first & 0x7F
        if count > 4 or pos + count > limit:
            raise InspectionError("der_length", "DER length is out of range")
        length = int.from_bytes(data[pos : pos + count], "big")
        pos += count
    if pos + length > limit:
        raise InspectionError("der_truncated", "DER element extends beyond its parent")
    return Node(tag, pos, pos + length)


def children(data: bytes, node: Node) -> list[Node]:
    if not node.constructed:
        raise InspectionError("der_malformed", "expected a constructed DER element")
    out = []
    pos = node.start
    while pos < node.end:
        child = read_node(data, pos, node.end)
        out.append(child)
        pos = child.end
        if len(out) > 4096:
            raise InspectionError("der_malformed", "too many DER elements")
    return out


def oid(data: bytes, node: Node) -> str:
    raw = data[node.start : node.end]
    if node.tag != 0x06 or not raw or len(raw) > 64:
        raise InspectionError("der_malformed", "expected an object identifier")
    parts = [raw[0] // 40, raw[0] % 40]
    value = 0
    for byte in raw[1:]:
        value = (value << 7) | (byte & 0x7F)
        if not byte & 0x80:
            parts.append(value)
            value = 0
    return ".".join(str(p) for p in parts)


def _string(data: bytes, node: Node) -> str | None:
    raw = data[node.start : node.end][:256]
    if node.tag in (0x0C, 0x13, 0x16, 0x14):  # UTF8String, PrintableString, IA5String, T61String
        return raw.decode("utf-8", errors="replace")
    if node.tag == 0x1E:  # BMPString
        return raw.decode("utf-16-be", errors="replace")
    return None


def _name(data: bytes, node: Node) -> dict[str, str]:
    out: dict[str, str] = {}
    for rdn in children(data, node):
        for attribute in children(data, rdn):
            parts = children(data, attribute)
            if len(parts) == 2 and parts[0].tag == 0x06:
                key = oid(data, parts[0])
                value = _string(data, parts[1])
                if value is not None and key not in out:
                    out[key] = value
    return out


def _time(data: bytes, node: Node) -> str | None:
    text = data[node.start : node.end].decode("ascii", errors="replace")
    try:
        if node.tag == 0x17:  # UTCTime YYMMDDHHMMSSZ
            parsed = datetime.strptime(text, "%y%m%d%H%M%SZ")
        elif node.tag == 0x18:  # GeneralizedTime
            parsed = datetime.strptime(text, "%Y%m%d%H%M%SZ")
        else:
            return None
    except ValueError:
        return None
    return parsed.replace(tzinfo=timezone.utc).isoformat()


def certificate_summary(data: bytes, cert: Node) -> CertificateSummary:
    tbs = children(data, children(data, cert)[0])
    index = 1 if tbs and tbs[0].tag == 0xA0 else 0  # optional [0] version
    if len(tbs) < index + 6:
        raise InspectionError("der_malformed", "certificate is missing fields")
    issuer = _name(data, tbs[index + 2])
    validity = children(data, tbs[index + 3])
    subject = _name(data, tbs[index + 4])
    return CertificateSummary(
        subject_cn=subject.get(OID_CN),
        subject_ou=subject.get(OID_OU),
        subject_o=subject.get(OID_O),
        issuer_cn=issuer.get(OID_CN),
        not_before=_time(data, validity[0]) if validity else None,
        not_after=_time(data, validity[1]) if len(validity) > 1 else None,
    )


def cms_certificates(blob: bytes) -> list[CertificateSummary]:
    """Certificates embedded in a CMS SignedData blob, leaf first as Apple orders them."""
    root = read_node(blob, 0)
    parts = children(blob, root)
    if len(parts) < 2 or oid(blob, parts[0]) != OID_SIGNED_DATA or parts[1].tag != 0xA0:
        raise InspectionError("cms_malformed", "code signature CMS blob is not SignedData")
    signed = children(blob, parts[1])
    if not signed:
        raise InspectionError("cms_malformed", "SignedData is empty")
    fields = children(blob, signed[0])
    certificates = next((f for f in fields if f.tag == 0xA0), None)
    if certificates is None:
        return []
    out = []
    for cert in children(blob, certificates)[:MAX_CERTIFICATES]:
        out.append(certificate_summary(blob, cert))
    return out
