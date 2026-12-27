"""Metadata-only parsing of embedded.mobileprovision.

The profile is a CMS-signed plist. We locate the embedded XML plist and read a few fields.
Certificates and device lists are never stored: we keep only counts. The CMS signature is not
verified here and the result is never treated as proof of anything.
"""

from __future__ import annotations

import plistlib
from dataclasses import asdict, dataclass
from typing import Any

from .errors import InspectionError


@dataclass
class ProfileSummary:
    kind: str  # development | ad_hoc | enterprise | app_store | unknown
    name: str | None
    team_ids: list[str]
    team_name: str | None
    app_id: str | None
    expires_at: str | None
    provisioned_device_count: int
    certificate_count: int
    get_task_allow: bool

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


def parse_mobileprovision(data: bytes) -> ProfileSummary:
    start = data.find(b"<?xml")
    end = data.find(b"</plist>", start)
    if start == -1 or end == -1:
        raise InspectionError("profile_malformed", "provisioning profile contains no plist")
    try:
        plist = plistlib.loads(data[start : end + len(b"</plist>")])
    except Exception as exc:
        raise InspectionError("profile_malformed", "provisioning profile plist is invalid") from exc
    if not isinstance(plist, dict):
        raise InspectionError("profile_malformed", "provisioning profile plist is not a dictionary")

    entitlements = plist.get("Entitlements") if isinstance(plist.get("Entitlements"), dict) else {}
    devices = plist.get("ProvisionedDevices")
    device_count = len(devices) if isinstance(devices, list) else 0
    get_task_allow = entitlements.get("get-task-allow") is True
    if plist.get("ProvisionsAllDevices") is True:
        kind = "enterprise"
    elif get_task_allow:
        kind = "development"
    elif device_count > 0:
        kind = "ad_hoc"
    elif "ProvisionedDevices" not in plist:
        kind = "app_store"
    else:
        kind = "unknown"

    team_ids = [t for t in plist.get("TeamIdentifier", []) if isinstance(t, str)][:4]
    expires = plist.get("ExpirationDate")
    certs = plist.get("DeveloperCertificates")
    app_id = entitlements.get("application-identifier")
    return ProfileSummary(
        kind=kind,
        name=_s(plist.get("Name")),
        team_ids=team_ids,
        team_name=_s(plist.get("TeamName")),
        app_id=app_id if isinstance(app_id, str) else None,
        expires_at=expires.isoformat() if hasattr(expires, "isoformat") else None,
        provisioned_device_count=device_count,
        certificate_count=len(certs) if isinstance(certs, list) else 0,
        get_task_allow=get_task_allow,
    )


def _s(value: Any) -> str | None:
    return value[:255] if isinstance(value, str) else None
