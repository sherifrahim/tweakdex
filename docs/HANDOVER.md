# Handover

State of Tweakdex as of 28 Dec 2026. Read `AGENTS.md` first for the rules, setup and tests. This file
says what is done, what is left (with file pointers) and what waits on the owner. Update it in the same
commit as any change that alters these lists.

## 1. Done

| Milestone | What exists | Tests |
| --- | --- | --- |
| M1 Architecture, design system | `docs/01..07`, Next.js app shell, Tailwind tokens, owned UI components | web build |
| M2 Database and auth | 14 core tables, RLS everywhere, audit log, job queue, Supabase SSR auth (magic link, GitHub OAuth wired) | `supabase/tests/test_01..06` |
| Private-site wall | Every page and API route needs a signed-in account listed in `ALLOWED_EMAILS` (`web/src/lib/access.ts`, `web/src/proxy.ts`, `web/src/lib/api/guard.ts`). API responses are `Cache-Control: private` | `web/src/lib/access.test.ts`, `wall.test.ts` |
| M3 Catalogue | Search, filters, app pages, categories, favourites, paginated version history (`app_version_history()`, `GET /api/v1/apps/{slug}/versions`, `/apps/{slug}/versions`) | `test_02`, `test_10_version_history.sql` |
| M4 Admin and moderation | `/admin`, moderation queue, rights verification with evidence, reports, roles, audit viewer | `test_07` |
| M5 Repository ingestion | AltStore crawler with SSRF guard, ETags, backoff, version sources; "Build 813"-style versions normalised | `test_08`, worker `test_sync_db.py`, `test_altstore.py` |
| M6 IPA intelligence | Static inspection, signing metadata, encryption detection, policy, inspect, scan and purge jobs | worker `test_ipa.py`, `test_fuzz.py`, `test_artifact_jobs_db.py` |
| M7 Secure distribution | See section 2. Screens: "Attach package" on `/submit` (`web/src/components/community/package-upload.tsx`, hashes in the browser with `web/src/lib/sha256.ts`), Publish and Take down on `/admin/packages` | `test_11_distribution_flow.sql`, worker `test_promotion_db.py`, `test_storage_s3.py`, web `src/lib/storage/s3.test.ts` |
| M8 Libraries and notifications | In-app alerts on new versions of saved apps; email digests (`supabase/migrations/20261228000400_email_digests.sql`, `worker/src/tweakdex_worker/digest.py`); web push (`20261228000500_web_push.sql`, `worker/src/tweakdex_worker/push.py`, `web/public/sw.js`, `web/src/components/library/push-toggle.tsx`, `web/src/app/manifest.ts`). The worker's scheduler sends due digests and pushes each pass | `test_09`, `test_12_email_digests.sql`, `test_13_web_push.sql`, worker `test_digest.py`, `test_push.py` (real RFC 8291 encryption with throwaway keys) |
| M9 iOS companion | `ios/`: SwiftUI app with PKCE sign-in, catalogue, app pages, library, update alerts, gated downloads. API accepts `Authorization: Bearer` (`web/src/lib/supabase/bearer.ts`, `server.ts`, `session.ts`) | `ios/TweakdexKit/Tests`, CI `ios` job (simulator build), web `bearer.test.ts` |

Seed data on the live project: 9 categories and 5 approved open-source apps (UTM, UTM SE, iSH, iTorrent,
PojavLauncher) from developer-run AltStore sources (`supabase/seeds/0001_open_source_apps.sql`). No
package files are stored anywhere.

## 2. How distribution works (M7)

1. A signed-in user with a draft or submitted `new_app` or `new_version` submission calls
   `POST /api/v1/uploads` with `submission_id`, `sha256`, `size_bytes`. `request_upload()` records a
   quarantined, unverified artifact at `uploads/<user id>/<artifact id>.ipa` and the web server returns a
   15-minute presigned PUT whose signature covers Content-Length and `x-amz-checksum-sha256`.
2. The client PUTs the file, then calls `POST /api/v1/uploads/{id}/complete`. The server checks the
   object's size, and `complete_upload()` queues `artifact_inspect`.
3. Worker: `artifact_inspect` re-hashes and statically inspects; `artifact_scan` runs the configured
   scanners. A clean result leaves the artifact `ready`.
4. Staff: `POST /api/v1/admin/artifacts/{id}/publish` (`publish_artifact()`) with the version and rights.
   It checks the gate as it will stand after promotion and queues `artifact_promote`.
5. Worker: `promote_artifact` copies the file to `packages/<sha[0:2]>/<sha>.ipa` in the artifacts
   bucket, re-hashes the copy and calls `complete_promotion()`. The gate trigger decides; on refusal the
   copy is deleted.
6. Downloads: `GET /api/v1/artifacts/{id}/download` calls `authorize_download()` (gate, 60 per hour per
   user, recorded in `artifact_downloads`) and redirects to a 5-minute presigned GET.
7. Takedowns: `POST /api/v1/admin/artifacts/{id}/takedown`, `POST /api/v1/admin/apps/{id}/takedown`.
   Both withdraw at once and queue purges. Revoking an app's rights also queues purges (M4).
8. The worker's scheduler calls `enqueue_distribution_maintenance()`, which purges abandoned uploads,
   rejected or flagged files after 7 days, withdrawn files, files of closed submissions, and files
   whose rights stay unverified for 30 days.

The gate (`app_private.gate_violation`): linked to a version of an approved app with verified
open-source or authorised rights; the artifact's own rights not unverified; in the artifacts bucket;
not purged; inspected; `is_encrypted = false`; bundle ID equal to the app's; at least one clean scan and
no malicious or suspicious one.

## 3. Left to build (no owner input needed)

1. **iOS**: device testing, an app icon, deep links from update notifications to the app page
   (`userInfo["slug"]` is already set in `ios/Tweakdex/AppModel.swift`).
2. Lighthouse and the 10k-app search timing for M3 have not been measured.
3. Advisors: run Supabase's security and performance advisors after the next migrations and fix
   findings in a new migration.

## 4. Waits on the owner (Sherif)

None of these can be done by an agent. Values go into hosting settings, never the repo or a chat.

1. Sign in once to the site, then promote that account to admin (`docs/05-infrastructure-deployment.md`
   5.3 step 4).
2. Cloudflare R2: buckets `quarantine` and `artifacts` (and `media`), and two API tokens limited to them
   (web and worker). Variables: `S3_*` (see `AGENTS.md`). The `quarantine` bucket needs a CORS rule
   allowing `PUT` from the site's origin with headers `content-type` and `x-amz-checksum-sha256`,
   because browsers upload straight to it.
3. Hosting: the web app (Vercel by default) and the worker (Fly.io or Railway).
4. The worker database password, then run `supabase/roles/worker_role.sql` (re-run it after each
   change to that file).
5. Supabase Auth settings: site URL, redirect URLs `https://<site>/auth/callback` and
   `tweakdex://auth-callback` (for the iOS app), GitHub OAuth app, SMTP for sign-in emails.
6. A malware scanner: self-hosted ClamAV (`CLAMAV_HOST`) or a VirusTotal key. Without one nothing is
   ever marked clean, so nothing can be published.
7. SMTP for digests (`SMTP_*`, can be the same provider as item 5).
8. A takedown contact address in `web/src/config/site.ts`.
9. VAPID keys for web push (`NEXT_PUBLIC_VAPID_PUBLIC_KEY` on the web app, `VAPID_PRIVATE_KEY` and
   `VAPID_SUBJECT` on the worker). On iPhone, push works only after adding the site to the Home Screen.
10. Any real package upload or publication. Only open-source or rights-verified packages, ever.

## 5. Live database

Supabase project ref `mnkkdliwqudofuqgpykm`. Migrations applied, history matching the file names:
`20261227000100` to `20261227000700`, `20261228000100_version_history`,
`20261228000200_distribution_job_type`, `20261228000300_distribution`,
`20261228000400_email_digests`, `20261228000500_web_push`. The `ios_worker` role does not exist yet (owner item 4). No auth users
exist yet.

## 6. Merging local work

`main` is the source of truth. If you have local commits made before 28 Dec 2026, rebase them onto
`main`. Migrations added locally must be renamed to versions later than the newest file on `main`
before they are applied anywhere, or the order breaks.
