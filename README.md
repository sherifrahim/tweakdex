# Tweakdex

An iOS application discovery, repository and package intelligence platform. Browsing is free.
Packages are only hosted and distributed when redistribution rights are verified. Everything
else is listed as metadata only. Uploaded binaries are inspected statically and never executed.

Formerly the working name IOS-cracks. See `docs/01-system-architecture.md` 1.5 for naming rules.

## Layout

| Path | What |
| --- | --- |
| `docs/` | Architecture, database, API, security, infrastructure, milestones, credentials |
| `web/` | Next.js 16 App Router, strict TypeScript, Tailwind v4, owned shadcn-style UI |
| `supabase/` | Migrations, RLS, seed, worker role, SQL test suite |
| `worker/` | Python worker: job queue, repository crawler, static IPA inspection, scanner adapters, package promotion and purges |
| `ios/` | SwiftUI companion app and the TweakdexKit Swift package |
| `AGENTS.md`, `docs/HANDOVER.md` | Start here if you are an AI coding agent or a new developer |

## State

| Milestone | State |
| --- | --- |
| M1 Architecture and design system | Done |
| M2 Database and auth | Done, needs a Supabase project to run live |
| M3 Catalogue | Done: search, app pages, paginated version history, categories, library and API |
| M4 Admin and moderation | Done: staff area, community submissions and reports, audited moderation functions |
| M5 Repository ingestion | Done: AltStore crawler with SSRF guard, ETags, backoff and version sources. Needs the worker deployed |
| M6 IPA intelligence | Done: static inspection, signing metadata, policy, inspect/scan/purge jobs. Scanners off until configured |
| M7 Secure distribution | Built and tested against an S3 emulator: uploads to quarantine, gate trigger, staff publish, promotion, five-minute download links, takedowns, purge sweep. Needs R2 buckets and keys to run live. Upload and publish screens not built yet |
| M8 Libraries and notifications | Done for in-app. Email digests built, send once SMTP is configured. Web push not built |
| M9 iOS companion | Built in `ios/`: PKCE sign-in, catalogue, library, update alerts, gated downloads. CI runs its tests and a simulator build. Not tried on a device yet |

Nothing in the UI is sample data. Without Supabase configured, pages say so.

## Run locally

```bash
# Database tests (needs Postgres 16 binaries, or DATABASE_URL to an empty database)
supabase/tests/run.sh

# Web
cd web
cp .env.example .env.local   # fill in Supabase values
npm install --legacy-peer-deps
npm run dev                  # http://localhost:3000
npm test && npm run typecheck && npm run lint && npm run build

# Worker
cd worker
python3 -m pip install -e '.[dev]'
TWEAKDEX_TEST_PG=postgresql://postgres:postgres@localhost:5432/postgres python3 -m pytest
tweakdex-inspect path/to/app.ipa
tweakdex-worker check-source https://example.org/apps.json
```

With the Supabase CLI: `supabase start`, then `supabase db reset` applies migrations and seed.

```bash
# iOS companion (on a Mac with Xcode 16)
swift test --package-path ios/TweakdexKit
brew install xcodegen && xcodegen generate --spec ios/project.yml && open ios/Tweakdex.xcodeproj
```

## Content policy

No DRM circumvention, no pirated or cracked paid apps, no distribution of signing certificates,
and no execution of uploaded binaries. The database enforces that an unverified or encrypted
package cannot be published with a stored binary, and a trigger re-checks the full distribution gate
on every write that publishes a stored package.
