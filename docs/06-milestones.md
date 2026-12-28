# 6. Milestones and dependencies

```
M1 Architecture & design system
 └─> M2 Database & auth
      ├─> M3 Catalogue ──────────────┐
      ├─> M4 Admin & moderation ─────┼─> M7 Secure distribution ─> M8 Libraries & notifications ─> M9 iOS companion
      ├─> M5 Repository ingestion ───┤
      └─> M6 IPA intelligence ───────┘
```

M3 to M6 can proceed in parallel once M2 is done. M7 needs M4 (rights decisions), M5 or M6 (artifacts) and M6 (inspection and scanning). M9 needs a stable public API from M3 and M8.

| # | Milestone | Deliverables | Depends on | Exit criteria | State |
| --- | --- | --- | --- | --- | --- |
| M1 | Architecture and design system | These docs. Next.js app shell, Tailwind tokens, owned UI components (Button, Badge, Input, Card), app card, rights badge, header, responsive layout tuned for iPhone Safari (safe areas, 16px inputs, no hover-only affordances) | none | `npm run build`, typecheck and tests pass | Done in foundation |
| M2 | Database and auth | All 14 entities, enums, constraints, indexes, RLS, column privileges, audit triggers, distribution gate function, job enqueue function. Supabase SSR auth wiring, magic link and GitHub OAuth sign-in, callback route, profile API, role guard | M1 | SQL tests pass on Postgres 16 including RLS cases | Done in foundation (needs your Supabase project to run live) |
| M3 | Application catalogue | Home with featured and recent apps, catalogue with search (full text plus trigram), filters (category, rights), keyset pagination, app detail with version history and artifact metadata, category pages, favourites | M2 | Lighthouse mobile above 90, search under 100 ms at 10k apps | Done (test_10_version_history). Lighthouse and 10k-app timing not measured yet |
| M4 | Administrative dashboard | Staff-only area: submission queue, rights verification with evidence, report handling, user roles, audit log viewer, category management | M2 | Every staff action writes an audit entry | Done (test_07_moderation) |
| M5 | Repository ingestion engine | Python crawler for AltStore sources, SSRF guard, ETag caching, schema validation, upsert into repository_apps, bundle ID matching, scheduling, failure backoff | M2 | Syncs a 1,000-app source in under 30 s, resilient to malformed input | Done (worker integration tests). Not yet run against a live source |
| M6 | IPA intelligence engine | Streaming SHA-256, zip safety, Info.plist, embedded.mobileprovision, Mach-O load commands (encryption, code signature, entitlements, team ID), App Store residue detection, malware scan adapters | M2 | Fuzzed with malformed IPAs, no crashes or unbounded memory | Done (mutation fuzzing in the suite). R2 storage moves to M7; scanners off until configured |
| M7 | Secure package distribution | Presigned upload flow, quarantine to artifacts promotion, gate enforcement, download endpoint, purge of unverified binaries, takedown flow | M4, M6 | Gate cannot be bypassed in tests (API and SQL) | Done in code (test_11_distribution_flow, worker test_promotion_db, web s3.test). Needs R2 buckets and keys to run live. Upload screen on /submit and publish and takedown on /admin/packages |
| M8 | Personal libraries and notifications | Library view, update detection when a new version of a favourite is published, email digest, web push for iPhone home-screen web app | M3, M7 | Notification within one sync cycle of a new version | In-app done (trigger on app_versions). Email digests (worker `digest.py`) and web push (worker `push.py`, `web/public/sw.js`, toggle on /library) built; they send once SMTP and VAPID keys are set |
| M9 | iOS companion ecosystem | Native SwiftUI app consuming `/api/v1`, sign in with PKCE, library, update alerts. Distributed without a paid account via TestFlight alternatives or source builds. Any App Store listing is optional and a separate decision | M3, M8 | | Built in `ios/` (TweakdexKit tests and a simulator build run in CI on macOS). Not run on a device or against a deployed site yet |

## Risks

- Naming (see `01-system-architecture.md` 1.5).
- Supply of genuinely redistributable iOS packages is small. Most value at launch is discovery and metadata. Plan content around open-source iOS apps first.
- VirusTotal free tier forbids commercial use and is rate limited. Budget for a paid plan or self-host ClamAV.
- iOS installation of IPAs without a paid developer account depends on user-side tools (AltStore, SideStore, or local signing with a free Apple ID). The platform only provides verified files and metadata, which keeps it independent of those tools.
