"""Turns an inspection into review findings and hard blocks.

Hard blocks stop distribution regardless of what the submitter claims. Review findings send the
package to a moderator. Neither ever loosens the rights rules enforced in the database.
"""

from __future__ import annotations

from dataclasses import dataclass, field

from .ipa import Inspection

INJECTION_MARKERS = ("substrate", "substitute", "ellekit", "libhooker", "frida", "cydia", "tweakinject")


@dataclass
class PolicyResult:
    blocked: list[str] = field(default_factory=list)
    review: list[str] = field(default_factory=list)

    @property
    def distributable_candidate(self) -> bool:
        return not self.blocked


def evaluate(inspection: Inspection, expected_bundle_id: str | None = None) -> PolicyResult:
    result = PolicyResult()

    encrypted_nested = [b["path"] for b in inspection.nested_bundles if b.get("encrypted")]
    if inspection.is_encrypted:
        where = f" (also in {', '.join(encrypted_nested[:3])})" if encrypted_nested else ""
        result.blocked.append(f"fairplay_encrypted: App Store encrypted binary, cannot be redistributed{where}")
    elif inspection.app_store_residue:
        result.blocked.append(
            "decrypted_app_store_binary: App Store purchase metadata present on an unencrypted binary"
        )

    libraries = [lib.lower() for lib in inspection.linked_libraries + inspection.embedded_frameworks]
    injected = sorted({lib for lib in libraries if any(marker in lib for marker in INJECTION_MARKERS)})
    if injected:
        result.review.append("code_injection: links hooking or injection libraries (" + ", ".join(injected[:5]) + ")")

    profile = inspection.provisioning or {}
    if profile.get("kind") == "enterprise":
        result.review.append("enterprise_profile: signed with an enterprise profile, check for certificate abuse")

    if expected_bundle_id and expected_bundle_id != inspection.bundle_id:
        result.review.append(
            f"bundle_mismatch: package is {inspection.bundle_id}, submission says {expected_bundle_id}"
        )

    entitlements = inspection.entitlements or {}
    sensitive = [
        key for key in entitlements
        if key.startswith("com.apple.private.") or key in ("platform-application", "com.apple.springboard.debugapplications")
    ]
    if sensitive:
        result.review.append("private_entitlements: " + ", ".join(sorted(sensitive)[:5]))

    signing = inspection.signing or {}
    certificates = signing.get("certificates") or []
    if certificates:
        leaf = certificates[0]
        issuer = (leaf.get("issuer_cn") or "").lower()
        if "apple" not in issuer:
            result.review.append(f"signer_not_apple_issued: leaf certificate issued by {leaf.get('issuer_cn') or 'unknown'}")
        subject = (leaf.get("subject_cn") or "").lower()
        if profile.get("kind") == "enterprise" or "enterprise" in subject:
            result.review.append("enterprise_certificate: check that this team authorised distribution")
    if signing.get("hash_types") == ["sha1"]:
        result.review.append("weak_signature_hash: code directory uses SHA-1 only")

    result.review.extend(f"note: {note}" for note in inspection.notes)
    result.review.extend(f"note: {note}" for note in signing.get("notes", []))
    return result
