import io
import zipfile

import pytest

from builders import fat_macho, ipa, mobileprovision, thin_macho
from tweakdex_worker.errors import InspectionError
from tweakdex_worker.hashing import sha256_stream
from tweakdex_worker.ipa import Limits, inspect_ipa
from tweakdex_worker.policy import evaluate


def inspect(data: bytes, limits: Limits | None = None):
    return inspect_ipa(io.BytesIO(data), limits) if limits else inspect_ipa(io.BytesIO(data))


def test_extracts_bundle_signing_and_entitlements():
    exe = thin_macho(entitlements={"application-identifier": "ABCDE12345.org.example.app", "keychain-access-groups": ["x"]})
    result = inspect(ipa(executable=exe, profile=mobileprovision()))
    assert result.bundle_id == "org.example.app"
    assert (result.version, result.build, result.min_os_version) == ("1.4.2", "142", "16.0")
    assert result.team_id == "ABCDE12345"
    assert result.signing_identity == "org.example.app"
    assert result.is_encrypted is False
    assert result.architectures == ["arm64"]
    assert result.entitlements["keychain-access-groups"] == ["x"]
    assert result.linked_libraries == ["/usr/lib/libSystem.B.dylib"]
    assert result.provisioning["kind"] == "ad_hoc"
    assert result.provisioning["provisioned_device_count"] == 1
    assert result.provisioning["certificate_count"] == 1
    assert "DeveloperCertificates" not in result.provisioning
    assert evaluate(result).blocked == []


def test_fairplay_encrypted_binary_is_blocked():
    result = inspect(ipa(executable=thin_macho(cryptid=1)))
    assert result.is_encrypted is True
    assert any(b.startswith("fairplay_encrypted") for b in evaluate(result).blocked)


def test_decrypted_app_store_binary_is_blocked():
    data = ipa(extra={"iTunesMetadata.plist": b"<plist/>", "Payload/Example.app/SC_Info/Example.sinf": b"x"})
    result = inspect(data)
    assert result.is_encrypted is False
    assert result.app_store_residue == ["Payload/Example.app/SC_Info/Example.sinf", "iTunesMetadata.plist"]
    assert any(b.startswith("decrypted_app_store_binary") for b in evaluate(result).blocked)


def test_injection_libraries_and_enterprise_profiles_go_to_review():
    exe = thin_macho(dylibs=("/usr/lib/libSystem.B.dylib", "@executable_path/Frameworks/CydiaSubstrate.framework/CydiaSubstrate"))
    profile = mobileprovision(ProvisionsAllDevices=True)
    result = inspect(ipa(executable=exe, profile=profile))
    policy = evaluate(result, expected_bundle_id="com.other.app")
    assert policy.blocked == []
    joined = " ".join(policy.review)
    assert "code_injection" in joined
    assert "enterprise_profile" in joined
    assert "bundle_mismatch" in joined


def test_fat_binary_reports_all_architectures():
    exe = fat_macho((0x0100000C, thin_macho()), (0x01000007, thin_macho(cryptid=None, team_id=None)))
    result = inspect(ipa(executable=exe))
    assert result.architectures == ["arm64", "x86_64"]
    assert result.team_id == "ABCDE12345"


@pytest.mark.parametrize(
    ("data", "code"),
    [
        (b"not a zip", "not_zip"),
        (ipa(app="Example.app", extra={"Payload/Second.app/Info.plist": b"x"}), "multiple_app_bundles"),
        (ipa(info={"CFBundleIdentifier": "../../etc"}), "bad_bundle_id"),
        (ipa(info={"CFBundleExecutable": "../escape"}), "bad_executable"),
        (ipa(executable=b"#!/bin/sh\necho hi\n"), "not_macho"),
        (ipa(executable=thin_macho()[:40]), "macho_malformed"),
    ],
)
def test_malformed_packages_fail_with_a_code(data, code):
    with pytest.raises(InspectionError) as excinfo:
        inspect(data)
    assert excinfo.value.code == code


def test_missing_payload():
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as z:
        z.writestr("readme.txt", "hello")
    with pytest.raises(InspectionError) as excinfo:
        inspect(buffer.getvalue())
    assert excinfo.value.code == "no_app_bundle"


def test_zip_bomb_is_rejected_before_reading():
    bomb = ipa(extra={"Payload/Example.app/padding.bin": b"\x00" * (8 * 1024 * 1024)})
    with pytest.raises(InspectionError) as excinfo:
        inspect(bomb)
    assert excinfo.value.code == "compression_ratio"


def test_entry_and_size_limits():
    with pytest.raises(InspectionError) as excinfo:
        inspect(ipa(), Limits(max_entries=2))
    assert excinfo.value.code == "too_many_entries"
    with pytest.raises(InspectionError) as excinfo:
        inspect(ipa(), Limits(max_total_uncompressed=100))
    assert excinfo.value.code == "too_large"


def test_signature_offsets_are_bounds_checked():
    exe = bytearray(thin_macho())
    # Corrupt the LC_CODE_SIGNATURE size so it points past the end of the image.
    idx = exe.find((0x1D).to_bytes(4, "little"))
    exe[idx + 12 : idx + 16] = (10_000_000).to_bytes(4, "little")
    with pytest.raises(InspectionError) as excinfo:
        inspect(ipa(executable=bytes(exe)))
    assert excinfo.value.code == "signature_truncated"


def test_sha256_stream_enforces_limit():
    digest, size = sha256_stream(io.BytesIO(b"abc"))
    assert digest == "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
    assert size == 3
    with pytest.raises(ValueError):
        sha256_stream(io.BytesIO(b"abcd"), max_bytes=3)


# ---------------------------------------------------------------------------
# Signing metadata, nested bundles and Info.plist intelligence
# ---------------------------------------------------------------------------
from builders import cms_signed_data, der_certificate  # noqa: E402
from tweakdex_worker import macho  # noqa: E402


def test_signing_certificates_from_the_cms_blob():
    leaf = der_certificate({"cn": "Apple Development: Jane Doe (Q1W2E3R4T5)", "ou": "ABCDE12345", "o": "Jane Doe"},
                           {"cn": "Apple Worldwide Developer Relations Certification Authority"})
    root = der_certificate({"cn": "Apple Worldwide Developer Relations Certification Authority"}, {"cn": "Apple Root CA"})
    exe = thin_macho(cms=cms_signed_data(leaf, root), cd_flags=macho.CS_RUNTIME)
    result = inspect(ipa(executable=exe))
    signing = result.signing
    assert signing["kind"] == "certificate" and signing["flags"] == ["runtime"] and signing["hash_types"] == ["sha256"]
    assert signing["code_directory_version"] == "0x20400"
    first = signing["certificates"][0]
    assert first["subject_ou"] == "ABCDE12345" and first["subject_cn"].startswith("Apple Development")
    assert first["not_after"] == "2027-01-01T00:00:00+00:00"
    assert len(signing["certificates"]) == 2
    assert evaluate(result).review == []


def test_signer_mismatches_and_foreign_issuers_go_to_review():
    leaf = der_certificate({"cn": "iPhone Distribution: Someone Else", "ou": "ZZZZZ99999"}, {"cn": "Shady Signing CA"})
    result = inspect(ipa(executable=thin_macho(cms=cms_signed_data(leaf))))
    review = " ".join(evaluate(result).review)
    assert "signer_not_apple_issued" in review
    assert "signing certificate team does not match" in review


def test_adhoc_and_broken_cms_are_reported_not_fatal():
    adhoc = inspect(ipa(executable=thin_macho(cd_flags=macho.CS_ADHOC, team_id=None)))
    assert adhoc.signing["kind"] == "adhoc" and "adhoc" in adhoc.signing["flags"]
    broken = inspect(ipa(executable=thin_macho(cms=b"\x30\x03\x06\x01\x00")))
    assert broken.signing["notes"] and broken.signing["notes"][0].startswith("cms_unreadable")
    assert any("cms_unreadable" in r for r in evaluate(broken).review)


def test_nested_bundles_are_inspected_and_encryption_anywhere_blocks():
    import plistlib

    ext_info = plistlib.dumps({"CFBundleIdentifier": "org.example.app.widget", "CFBundleExecutable": "Widget",
                               "NSExtension": {"NSExtensionPointIdentifier": "com.apple.widgetkit-extension"}})
    alien_info = plistlib.dumps({"CFBundleIdentifier": "com.tracker.sdk", "CFBundleExecutable": "Sdk"})
    files = {
        "Payload/Example.app/PlugIns/Widget.appex/Info.plist": ext_info,
        "Payload/Example.app/PlugIns/Widget.appex/Widget": thin_macho(cryptid=1),
        "Payload/Example.app/PlugIns/Sdk.appex/Info.plist": alien_info,
        "Payload/Example.app/PlugIns/Sdk.appex/Sdk": thin_macho(),
    }
    result = inspect(ipa(extra=files))
    widget = next(b for b in result.nested_bundles if b["path"] == "PlugIns/Widget.appex")
    assert widget == {"path": "PlugIns/Widget.appex", "bundle_id": "org.example.app.widget", "encrypted": True,
                      "extension_point": "com.apple.widgetkit-extension"}
    assert result.is_encrypted is True
    policy = evaluate(result)
    assert any("PlugIns/Widget.appex" in b for b in policy.blocked)
    assert any("unrelated bundle ID" in r for r in policy.review)


def test_info_plist_intelligence():
    info = {
        "CFBundleURLTypes": [{"CFBundleURLSchemes": ["example", "example-auth"]}, "junk"],
        "UIDeviceFamily": [1, 2],
        "UIRequiredDeviceCapabilities": ["arm64", "nfc"],
        "NSCameraUsageDescription": "Scan", "NSFaceIDUsageDescription": "Unlock", "NSOther": "x",
    }
    result = inspect(ipa(info=info))
    assert result.url_schemes == ["example", "example-auth"]
    assert result.device_families == ["ipad", "iphone"]
    assert result.required_capabilities == ["arm64", "nfc"]
    assert result.usage_descriptions == ["NSCameraUsageDescription", "NSFaceIDUsageDescription"]
