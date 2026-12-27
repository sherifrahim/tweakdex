"""tweakdex-worker: run the job loop, or check a repository source without touching the database."""

from __future__ import annotations

import argparse
import json
import logging
import sys

from .altstore import parse_source
from .errors import JobError


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="tweakdex-worker", description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    run = sub.add_parser("run", help="claim and run jobs until stopped")
    run.add_argument("--once", action="store_true", help="schedule, run at most one job, then exit")
    check = sub.add_parser("check-source", help="fetch and validate an AltStore source; prints a summary")
    check.add_argument("url")
    args = parser.parse_args(argv)
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")

    if args.command == "check-source":
        from .fetch import fetch_source

        try:
            result = fetch_source(args.url)
            parsed = parse_source(result.body)
        except JobError as error:
            print(json.dumps({"ok": False, "error": {"code": error.code, "message": error.message}}))
            return 2
        print(json.dumps({
            "ok": True,
            "name": parsed.name,
            "identifier": parsed.identifier,
            "apps": len(parsed.apps),
            "skipped": parsed.skipped,
            "warnings": parsed.warnings[:20],
            "sample": [
                {"bundle_id": a.bundle_id, "name": a.name, "latest": a.latest.version if a.latest else None,
                 "versions": len(a.versions), "has_download_link": bool(a.latest and a.latest.download_url)}
                for a in parsed.apps[:10]
            ],
            "bytes": len(result.body),
            "etag": result.etag,
        }, indent=2))
        return 0

    from . import jobs
    from .config import Settings
    from .db import connect
    from .runner import run_forever, run_once

    settings = Settings.from_env()
    if args.once:
        with connect(settings.database_url) as conn:
            jobs.requeue_stale(conn, settings.job_timeout_minutes)
            jobs.enqueue_due_syncs(conn)
            outcome = run_once(conn, settings)
        print(outcome or "idle")
        return 0
    run_forever(settings)
    return 0


if __name__ == "__main__":
    sys.exit(main())
