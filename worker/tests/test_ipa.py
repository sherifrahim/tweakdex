import io
import zipfile

import pytest

from builders import fat_macho, ipa, mobileprovision, thin_macho
from ioscracks_worker.errors import InspectionError
from ioscracks_worker.hashing import sha256_stream
from ioscracks_worker.ipa import Limits, inspect_ipa
from ioscracks_worker.policy import evaluate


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
