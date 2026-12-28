# Worker

Python service for repository ingestion and static IPA intelligence. It has no inbound network
surface. It claims jobs from `public.ingestion_jobs` (see `docs/03-api-architecture.md`) and connects
to Postgres as the least-privilege `ios_worker` role (`supabase/roles/worker_role.sql`).

**It never executes package code and never downloads packages from repositories.** Sources are read
for metadata and links only. Download links are stored as text in a column clients cannot read.

## Commands

```bash
tweakdex-worker run                 # job loop: scheduler, stale-lock recovery, one job at a time
tweakdex-worker run --once          # one pass, then exit (cron-friendly)
tweakdex-worker check-source URL    # fetch and validate an AltStore source, no database needed
tweakdex-inspect path/to/app.ipa    # static inspection of a local file, prints JSON
```

## Modules

| Module | Role |
| --- | --- |
| `jobs.py` | Claim with `FOR UPDATE SKIP LOCKED`, exponential backoff for transient errors, stale-lock recovery, scheduler with failure backoff |
| `runner.py` | Loop and job dispatch. Unexpected exceptions are stored as `internal: <type>` only |
| `netguard.py`, `fetch.py` | SSRF guard and bounded HTTPS client: 443 only, public addresses only, connection pinned to the vetted address, redirects re-checked, 10 MB cap |
| `altstore.py` | Source validation. Bad entries are skipped with warnings |
| `sync.py` | `repository_sync`: listings, auto-matching by bundle ID, version import from staff-approved version sources |
| `ipa.py`, `macho.py`, `der.py`, `provisioning.py` | Static inspection: Info.plist, nested extensions, Mach-O load commands, FairPlay encryption, code directory, entitlements, CMS signer certificates, provisioning profile |
| `policy.py` | Hard blocks (encrypted or decrypted App Store binaries) and review findings |
| `scanners.py` | ClamAV (clamd INSTREAM) and VirusTotal (hash lookup) adapters, both off until configured |
| `storage.py` | `LocalStorage` (development and tests) and `S3Storage` (Cloudflare R2 or any S3 API; `STORAGE_BACKEND=s3`) |
| `artifact_jobs.py` | `artifact_inspect`, `artifact_scan`, `artifact_purge`, `artifact_promote` (copy to the artifacts bucket, re-hash, then `complete_promotion()` in SQL decides) |

## Tests

```bash
python3 -m pip install -e '.[dev]'
python3 -m pytest                                  # unit tests; database tests are skipped
TWEAKDEX_TEST_PG=postgresql://postgres:postgres@localhost:5432/postgres python3 -m pytest   # everything
TWEAKDEX_FUZZ_ROUNDS=20000 python3 -m pytest tests/test_fuzz.py                            # longer fuzzing
```

The database tests create a fresh database per session, apply the real migrations, the worker role and
the SQL fixtures, and run the worker as `ios_worker`. All packages in tests are synthetic.
