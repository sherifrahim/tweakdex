"""Inspect a local IPA and print the findings as JSON. Static analysis only."""

from __future__ import annotations

import argparse
import json
import sys

from .errors import InspectionError
from .hashing import sha256_stream
from .ipa import inspect_ipa
from .policy import evaluate


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("ipa", help="path to the .ipa file")
    parser.add_argument("--expect-bundle-id", default=None)
    args = parser.parse_args(argv)

    with open(args.ipa, "rb") as handle:
        digest, size = sha256_stream(handle)
    try:
        inspection = inspect_ipa(args.ipa)
    except InspectionError as exc:
        print(json.dumps({"sha256": digest, "size_bytes": size, "error": {"code": exc.code, "message": exc.message}}))
        return 2
    policy = evaluate(inspection, args.expect_bundle_id)
    print(json.dumps({
        "sha256": digest,
        "size_bytes": size,
        "inspection": inspection.to_dict(),
        "policy": {"blocked": policy.blocked, "review": policy.review},
    }, indent=2))
    return 1 if policy.blocked else 0


if __name__ == "__main__":
    sys.exit(main())
