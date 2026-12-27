# IOS-cracks

An iOS application discovery, repository and package intelligence platform. Browsing is free.
Packages are only hosted and distributed when redistribution rights are verified. Everything
else is listed as metadata only. Uploaded binaries are inspected statically and never executed.

The working name signals piracy, which the product is not. See `docs/01-system-architecture.md` 1.5.

## Layout

| Path | What |
| --- | --- |
| `docs/` | Architecture, database, API, security, infrastructure, milestones, credentials |
| `web/` | Next.js 16 App Router, strict TypeScript, Tailwind v4, owned shadcn-style UI |
| `supabase/` | Migrations, RLS, seed, worker role, SQL test suite |
| `worker/` | Python worker: static IPA inspection (repository crawler to come) |

## State

| Milestone | State |
| --- | --- |
| M1 Architecture and design system | Done |
| M2 Database and auth | Done, needs a Supabase project to run live |
| M3 Catalogue | Search, app pages, version history, categories, library and API built. Version pagination pending |
| M6 IPA intelligence | Static parser and policy built and tested. Job loop, R2 and scanners pending |
| M4, M5, M7, M8, M9 | Not started |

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
python3 -m pytest
ioscracks-inspect path/to/app.ipa
```

With the Supabase CLI: `supabase start`, then `supabase db reset` applies migrations and seed.

## Content policy

No DRM circumvention, no pirated or cracked paid apps, no distribution of signing certificates,
and no execution of uploaded binaries. The database enforces that an unverified or encrypted
package cannot be published with a stored binary.
