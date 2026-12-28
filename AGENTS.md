# Instructions for AI coding agents

This file is for any AI coding agent (or person) working in this repository. Read it fully before
changing anything, then read `docs/HANDOVER.md` for the current state and what is left.

## What this is

Tweakdex is a private catalogue of sideloadable iOS apps: app profiles, version history, AltStore
source syncing, community submissions, static package (IPA) inspection, personal libraries, update
alerts, gated package downloads, and a SwiftUI companion app. Owner: Sherif (GitHub `sherifrahim`).

## Rules that always hold

1. **No cracked, pirated, decrypted or "modded" copies of paid or proprietary apps.** Do not source,
   list, seed, upload, link or load them, even for a private site and even if asked. Only open-source
   packages, or packages whose redistribution rights are verified with evidence, may be stored or
   distributed. Everything else is metadata only. Do not weaken this in code, data or docs.
2. **No secrets in the repository**, in commits, in docs, in test fixtures or in logs. Secrets live in
   the hosting provider's environment settings. `.env.example` files list variable names only. The
   Supabase publishable key is public by design; the secret key, database passwords and R2 keys are not.
3. **Never execute uploaded binaries.** Package inspection is static parsing only.
4. **The distribution gate is enforced in Postgres** (`app_private.gate_violation`, the
   `artifacts_distribution_gate` trigger, `artifact_is_distributable`). Never move the decision into
   application code only, and never add a path that publishes a stored package around it.
5. **Row level security on every table.** New tables need RLS and explicit grants, plus SQL tests.
6. **Push goes only to the major browser push services** (an allowlist in the database check on
   `push_subscriptions.endpoint`, in `web/src/lib/validation/push.ts` and in `worker/.../push.py`), so
   the worker never posts to a host a user chose.
7. **Crawler stores metadata and links only.** It never downloads or mirrors binaries from sources.
8. The product name avoids "crack", "iOS", "IPA" and "sideload" in branding.

## Setup

Requirements: Node 22, Python 3.12+, Postgres 16 client and server binaries (for tests), and for the
iOS app a Mac with Xcode 16 and XcodeGen.

```bash
# Web (Next.js 16)
cd web && cp .env.example .env.local && npm ci --legacy-peer-deps

# Worker (Python)
cd worker && python3 -m venv .venv && . .venv/bin/activate && pip install -e '.[dev]'
```

## Tests (all must pass before you push)

```bash
supabase/tests/run.sh                         # SQL suites: starts a throwaway Postgres 16, applies every migration
cd web && npm run typecheck && npm run lint && npm test && npm run build
cd worker && TWEAKDEX_TEST_PG=postgresql://postgres@localhost:5432/postgres pytest -q
swift test --package-path ios/TweakdexKit     # macOS only
```

- Worker database tests need `TWEAKDEX_TEST_PG` (an admin connection to an empty Postgres 16 server;
  each run creates and drops its own database). Without it they are skipped.
- S3 tests use moto (installed by the worker's dev extra). For web S3 tests start `moto_server -p 5055`
  and set `TWEAKDEX_TEST_S3=http://127.0.0.1:5055`.
- CI (`.github/workflows/ci.yml`) runs web, database, worker (with Postgres and moto) and ios (macOS)
  jobs on every push.

## Database migrations

- Files in `supabase/migrations/`, named `YYYYMMDDHHMMSS_name.sql`, forward-only, applied in order.
- Pick a version later than the newest file. The live project's migration history uses the same
  version and name as the file, so `supabase db push` treats applied files as done. If you apply a
  migration another way (SQL editor, an API), set its history row to the file's version and name.
- New enum values go in their own migration file (they cannot be used in the transaction that adds them).
- Grants for the `ios_worker` role go in `supabase/roles/worker_role.sql` (that role is created after
  the migrations). Re-run that file after changing it.
- Never drop data or policies on the live project without the owner's explicit yes.

## Environment variables (names only)

Web (`web/.env.example`): `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`,
`NEXT_PUBLIC_SITE_URL`, `NEXT_PUBLIC_MEDIA_ORIGIN`, `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `ALLOWED_EMAILS`,
`S3_ENDPOINT_URL`, `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_BUCKET_QUARANTINE`,
`S3_BUCKET_ARTIFACTS`, `S3_FORCE_PATH_STYLE`.

Worker (`worker/.env.example`): `DATABASE_URL`, `WORKER_ID`, `WORKER_POLL_SECONDS`,
`WORKER_JOB_TIMEOUT_MINUTES`, `WORKER_SCHEDULE_SECONDS`, `STORAGE_BACKEND`, `LOCAL_STORAGE_ROOT`,
`S3_*` (as above), `CLAMAV_HOST`, `CLAMAV_PORT`, `VIRUSTOTAL_API_KEY`, `SMTP_HOST`, `SMTP_PORT`,
`SMTP_USERNAME`, `SMTP_PASSWORD`, `SMTP_FROM`, `TWEAKDEX_SITE_URL`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`.

iOS (`ios/Tweakdex/Config.local.xcconfig`, git-ignored): `TWEAKDEX_BUNDLE_ID`, `TWEAKDEX_API_BASE_URL`,
`TWEAKDEX_SUPABASE_URL`, `TWEAKDEX_SUPABASE_PUBLISHABLE_KEY`.

## Branches and commits

- `main` is the source of truth. Push small commits, one milestone or one fix per commit, each with
  green tests. Rebase local work onto `main` before pushing; do not force-push `main`.
- Commit author: `Sherif Rahim <28657313+sherifrahim@users.noreply.github.com>` (his GitHub noreply
  address). Never commit with a personal email address.
- Commit messages: a short summary line, a blank line, then what changed and why.
- Update `docs/HANDOVER.md`, `docs/06-milestones.md` and the API table in `docs/03-api-architecture.md`
  in the same commit as the change they describe.

## Where things are

| Path | What |
| --- | --- |
| `docs/01..07` | Architecture, database, API, security, infrastructure, milestones, credentials |
| `docs/HANDOVER.md` | Current state, what is left, what waits on the owner |
| `web/src/app/api/v1/` | HTTP API (Route Handlers). Envelope `{ data, meta }` or `{ error: { code, message } }` |
| `web/src/lib/` | Server logic: `api/guard.ts` (auth, wall, CSRF), `catalogue/`, `distribution/`, `storage/s3.ts`, `supabase/` |
| `web/src/proxy.ts` | Runs on every request: CSP nonce, session refresh, private-site wall |
| `supabase/migrations/` | Schema, RLS, functions, triggers |
| `supabase/tests/` | SQL test suites (`test_NN_*.sql`) with `fixtures.sql` |
| `worker/src/tweakdex_worker/` | Job loop, crawler, inspection, storage, promotion |
| `ios/` | SwiftUI app (`Tweakdex/`), Swift package (`TweakdexKit/`), XcodeGen spec (`project.yml`) |
