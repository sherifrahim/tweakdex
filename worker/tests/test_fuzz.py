"""Mutation fuzzing: damaged packages must fail with InspectionError, never with another exception.

Seeded, so failures reproduce. Raise TWEAKDEX_FUZZ_ROUNDS for a longer local run.
"""

import io
import os
import random

import pytest

from builders import cms_signed_data, der_certificate, ipa, mobileprovision, thin_macho
from tweakdex_worker import macho
from tweakdex_worker.errors import InspectionError
from tweakdex_worker.ipa import Limits, inspect_ipa

ROUNDS = int(os.environ.get("TWEAKDEX_FUZZ_ROUNDS", "400"))
SMALL = Limits(max_total_uncompressed=64 * 1024 * 1024, max_executable_bytes=8 * 1024 * 1024)


def seed_package() -> bytes:
    leaf = der_certificate({"cn": "Apple Development: Fuzz", "ou": "ABCDE12345"}, {"cn": "Apple WWDR"})
    exe = thin_macho(entitlements={"application-identifier": "ABCDE12345.org.example.app"}, cms=cms_signed_data(leaf))
    return ipa(executable=exe, profile=mobileprovision(), info={"CFBundleURLTypes": [{"CFBundleURLSchemes": ["x"]}]})


def mutate(data: bytes, rng: random.Random) -> bytes:
    buf = bytearray(data)
    for _ in range(rng.randint(1, 12)):
        choice = rng.random()
        pos = rng.randrange(len(buf))
        if choice < 0.6:
            buf[pos] = rng.randrange(256)
        elif choice < 0.75:
            buf[pos:pos + 4] = rng.choice([b"\xff\xff\xff\xff", b"\x00\x00\x00\x00", b"\x7f\xff\xff\xff"])
        elif choice < 0.9:
            del buf[pos:pos + rng.randint(1, 64)]
        else:
            buf[pos:pos] = bytes(rng.randrange(256) for _ in range(rng.randint(1, 64)))
    return bytes(buf)


def check(data: bytes) -> None:
    try:
        inspect_ipa(io.BytesIO(data), SMALL)
    except InspectionError:
        pass


@pytest.mark.parametrize("seed", range(4))
def test_mutated_archives_fail_cleanly(seed):
    rng = random.Random(seed)
    base = seed_package()
    for _ in range(ROUNDS // 4):
        check(mutate(base, rng))


@pytest.mark.parametrize("seed", range(4))
def test_mutated_executables_fail_cleanly(seed):
    rng = random.Random(1000 + seed)
    leaf = der_certificate({"cn": "Apple Development: Fuzz", "ou": "ABCDE12345"}, {"cn": "Apple WWDR"})
    exe = thin_macho(entitlements={"a": [1, 2]}, cms=cms_signed_data(leaf), cd_flags=macho.CS_RUNTIME)
    for _ in range(ROUNDS // 4):
        check(ipa(executable=mutate(exe, rng)))


def test_mutated_profiles_and_plists_fail_cleanly():
    rng = random.Random(7)
    for _ in range(ROUNDS // 4):
        check(ipa(profile=mutate(mobileprovision(), rng)))
