# 1. System architecture

Product name: Tweakdex (renamed from the working name IOS-cracks, see "Naming" at the end of this file).

## 1.1 Goals and non-goals

Goals

- Free, searchable catalogue of iOS applications with rich app profiles, categories and version history.
- Discovery and synchronisation of third-party repository sources (AltStore-style JSON sources first).
- Community submissions of apps, versions and repositories, with moderation.
- IPA upload and static inspection: hashing, bundle metadata, signing metadata, entitlements, encryption state, malware scanning.
- Licence-aware distribution: only packages with established redistribution rights are ever hosted or served.
- User accounts, favourites and personal libraries. Admin and moderation dashboards.
- A future iOS companion app that consumes the same public API.

Non-goals (hard lines, enforced in code and schema)

- No DRM circumvention, no decryption of FairPlay-protected binaries, no pirated paid apps.
- No distribution or sharing of signing certificates or provisioning profiles.
- No execution of uploaded binaries, ever. All inspection is static parsing.
- No hosting of packages whose redistribution rights are unverified. Those are listed as metadata only.
- No dependency on a paid Apple Developer account for any part of the platform.

## 1.2 Component overview

```
                         +-----------------------------+
   iPhone Safari  ---->  |  Next.js web (App Router)    |  <---- iOS companion app (M9)
   Desktop browser       |  - Server Components (read)  |
                         |  - Route handlers /api/v1    |
                         |  - Server Actions (forms)    |
                         +------+---------------+------+
                                |               |
                 user JWT (RLS) |               | presigned URLs only
                                v               v
                   +----------------------+   +---------------------------+
                   | Supabase             |   | Cloudflare R2             |
                   | - Postgres + RLS     |   | - quarantine (private)    |
                   | - Auth (email, OAuth)|   | - artifacts (private)     |
                   | - ingestion_jobs     |   | - media (public via CDN)  |
                   +----------^-----------+   +-------------^-------------+
                              |                             |
                  worker role |  claim jobs (SKIP LOCKED)   | read/write objects
                              |                             |
                   +----------+-----------------------------+--+
                   | Python worker (separate deployable)        |
                   | - repository crawler (SSRF-guarded)        |
                   | - IPA intelligence engine (static only)    |
                   | - malware scan adapters (VirusTotal/ClamAV)|
                   | - retention / purge of unverified binaries |
                   +--------------------------------------------+
```

### Web (`web/`)

- Next.js 16 App Router, strict TypeScript, Tailwind CSS v4, shadcn/ui-style components owned in the repo.
- Reads happen in Server Components through a Supabase client bound to the visitor's session cookie, so Postgres RLS decides what each request can see. No privileged key is needed to render the public catalogue.
- Writes go through Route Handlers (`/api/v1/...`) and Server Actions. Every input is validated with zod, and authorization is checked on the server before the database call. RLS is the second, independent layer.
- `proxy.ts` (the Next 16 replacement for `middleware.ts`) refreshes the Supabase session cookie on navigation.
- The service-role key is only importable from `src/lib/supabase/admin.ts`, which is marked `server-only`. It is used for a small number of staff operations that must bypass RLS (issuing presigned R2 URLs after a gate check, enqueueing jobs).

### Database and auth (`supabase/`)

- Supabase Postgres holds all state, including the job queue (`ingestion_jobs`). Using Postgres as the queue avoids an extra broker and keeps job state transactional with the data it changes.
- Supabase Auth provides email magic link and OAuth (GitHub first). A trigger creates a `profiles` row for each new `auth.users` row.
- Roles: `user`, `moderator`, `admin` stored on `profiles.role`, changeable only by admins (trigger enforced).

### Object storage (Cloudflare R2)

Three buckets with different exposure:

| Bucket | Exposure | Contents |
| --- | --- | --- |
| `quarantine` | private | Raw uploads. Written only via presigned PUT. Read only by the worker. |
| `artifacts` | private | Packages that passed inspection, scanning and rights review. Served only via short-lived presigned GET after the distribution gate. |
| `media` | public (CDN) | Icons and screenshots extracted or uploaded, re-encoded. |

R2 is chosen for zero egress fees, which matters for package distribution.

### Worker (`worker/`)

- Python 3.12+, deployed independently of the web app (container on Fly.io, Railway, or any VM). It has no HTTP surface. It only connects outward to Postgres, R2 and scan APIs.
- Claims jobs with `SELECT ... FOR UPDATE SKIP LOCKED`, so several workers can run safely.
- Job types: `repository_sync`, `artifact_inspect`, `artifact_scan`, `artifact_purge`.
- Connects to Postgres with a dedicated `worker` login role (not the Supabase service key), with grants limited to what the jobs touch.
- IPA processing runs in an isolated, unprivileged container with a read-only root filesystem, no network except the allowlisted endpoints, CPU, memory and time limits. See `04-security-architecture.md`.

## 1.3 Key flows

### Browse (anonymous)

1. Request hits a Server Component.
2. Supabase server client (anon key + visitor cookie) queries `apps` and joins.
3. RLS returns only `approved` apps and `published` artifacts. Sensitive columns (`storage_key`, external download URLs) are not granted to `anon` or `authenticated` at all.

### Community submission with IPA

1. Signed-in user creates a submission (`POST /api/v1/submissions`), declaring claimed rights status and evidence (licence, source URL, written permission).
2. User requests an upload slot (`POST /api/v1/uploads`). Server validates size and content type, creates an `artifacts` row in `quarantined` state keyed by the declared SHA-256, and returns a presigned PUT URL for `quarantine/<artifact_id>`.
3. Client uploads directly to R2. Then calls `POST /api/v1/uploads/{id}/complete`, which enqueues `artifact_inspect`.
4. Worker streams the object, recomputes SHA-256 (mismatch rejects the artifact), parses the IPA statically, writes extracted metadata, then enqueues `artifact_scan`.
5. Scan results land in `security_scans`. A malicious verdict flags the artifact automatically (database trigger).
6. Moderator reviews submission and rights evidence in the admin dashboard and approves or rejects. Only an approved, verified-rights, clean, unencrypted artifact moves into the `artifacts` bucket and becomes distributable.
7. Rejected or unverified binaries are purged from R2 by `artifact_purge`. Hash and metadata are kept for provenance and for blocking re-uploads.

### Repository sync

1. A repository is submitted by a user or added by staff. It starts `pending` and is reviewed before the first sync.
2. A scheduled job enqueues `repository_sync` per active repository according to `sync_interval_minutes`.
3. Worker fetches the source with SSRF protection, ETag caching and size limits, validates the schema, and upserts `repository_apps` rows. Each entry is matched to an existing `apps` row by bundle ID, or left unmatched for moderators to link.
4. The worker does not download binaries listed by external repositories unless the matched app's rights are verified. External download URLs are never shown for apps whose rights are unverified.

### Download

1. `GET /api/v1/artifacts/{id}/download` (signed-in or anonymous, rate limited).
2. Server calls `public.artifact_is_distributable(id)`. If false, 404 with no hint about storage.
3. If true, the server issues a presigned GET valid for 5 minutes and writes an audit log entry.

## 1.4 Technology choices and reasons

| Concern | Choice | Reason |
| --- | --- | --- |
| Web framework | Next.js 16 App Router | Server Components keep data access server-side. Route handlers give a versioned API for the companion app. |
| Styling | Tailwind v4 + owned shadcn-style components | No runtime CSS-in-JS, design tokens in one CSS file, components are source code we control. |
| Validation | zod | One schema serves type inference and runtime checks. |
| DB | Supabase Postgres | RLS as a second authorization layer, Auth included, managed backups. |
| Queue | Postgres table + SKIP LOCKED | Transactional with data, no extra infrastructure at this scale. Swap to a broker only if throughput needs it. |
| Storage | Cloudflare R2 | S3 API, zero egress. |
| Worker | Python | `zipfile`, `plistlib`, `hashlib` and `struct` cover IPA and Mach-O parsing with the standard library. |

## 1.5 Naming

The working name "IOS-cracks" read as piracy ("cracked apps"), which risked action from hosting and CDN providers, payment processors, search engines, registrars and Apple app review. The product is now named Tweakdex.

Rules for the name and any future rename:

- Keep "iOS", "IPA", "crack", "mod" and "sideload" out of the product name. "iOS" is covered by Apple's trademark guidelines, and the others draw the same scrutiny the old name did.
- "Tweak" is used in the jailbreak community, so the site copy should make the verification and rights model clear from the first screen.
- Trademark and domain availability for "Tweakdex" have not been checked yet.

The product name lives in one place, `web/src/config/site.ts`.
