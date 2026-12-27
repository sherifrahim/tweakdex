# 4. Security architecture

## 4.1 Threat model (main threats)

| Threat | Example | Primary controls |
| --- | --- | --- |
| Malware distribution | Trojanised IPA uploaded as a popular app | Static inspection, malware scanning, moderation, distribution gate, reports, hash blocklist |
| Piracy and rights abuse | Decrypted App Store IPA, cracked paid app, "++" injected build of a proprietary app | Rights classification, FairPlay encryption detection, App Store metadata detection, metadata-only default, takedown flow |
| Certificate abuse | Enterprise or developer certificate shared to sign third-party apps | No certificate or profile distribution. Profiles are parsed for metadata only. Enterprise-profile builds are flagged for review |
| Privilege escalation | User sets own role to admin | Role change trigger, server-side role checks, RLS |
| Data exposure | Reading storage keys or unpublished artifacts | Column privileges, RLS, private buckets, presigned URLs only after gate |
| SSRF via repositories | Repository URL pointing at `169.254.169.254` | https only, DNS resolution with private range rejection, connection pinned to resolved IP, redirects re-checked, size and time limits |
| Parser attacks | Zip bomb, path traversal, malformed plist or Mach-O | Streaming with hard caps, no extraction to disk by name, bounded parsing, isolated container |
| Secret leakage | Service key in client bundle | `server-only` modules, env validation, no `NEXT_PUBLIC_` for secrets, secret scanning in CI |
| Account takeover | Credential stuffing | Supabase Auth with magic link and OAuth, no passwords stored by us, rate limits, optional MFA for staff (required) |

## 4.2 Package rights classification

Every app and every artifact carries a `rights_status`:

1. `open_source`: source code is public under a licence that permits redistribution of builds. Requires `license_spdx` and `source_code_url`. A moderator confirms the build corresponds to the source and that the licence allows redistribution.
2. `authorized_modified`: a modified build that the rights holder has authorised for redistribution. Requires evidence (written permission, or a licence that permits modified redistribution). A moderator verifies the evidence.
3. `unverified`: the default for everything. Listed as metadata only. Never hosted, never served, and external download URLs are not shown.

Only a moderator can set `rights_verified_at`. Classification by a submitter is a claim, stored on the submission, not on the app.

Automatic signals that block publication regardless of claimed status:

- `LC_ENCRYPTION_INFO` with `cryptid != 0`: the binary is FairPlay-encrypted, so it came from the App Store and cannot be redistributed.
- Presence of `iTunesMetadata.plist` or `SC_Info/` in the IPA: it was extracted from an App Store purchase. Combined with `cryptid == 0` this is a strong sign of a decrypted (cracked) App Store binary. It is flagged and rejected.
- Bundle ID matching a known App Store app while the claim is `open_source` without a matching public repository: held for manual review.

## 4.3 IPA intelligence engine safety

- Never executes, loads, links or signs uploaded code. No `codesign`, no simulators, no dynamic analysis on the platform.
- Reads the object as a stream into a temporary file inside an ephemeral container volume. Computes SHA-256 while streaming and rejects on mismatch with the declared hash.
- Zip handling: checks central directory entry count (max 50,000), total uncompressed size (max 4 GiB) and per-entry compression ratio (max 200:1). Members are read by name into memory with caps. Nothing is written to disk using archive-provided paths, so path traversal cannot occur.
- plist parsing via `plistlib` with a size cap. Provisioning profiles (CMS-signed) are parsed by locating the embedded XML plist; signatures are recorded, not trusted.
- Mach-O parsing is bounds-checked `struct` parsing of headers and load commands only.
- Container: non-root user, read-only root filesystem, `no-new-privileges`, all capabilities dropped, seccomp default profile, memory and CPU limits, wall-clock timeout per job, egress limited to Postgres, R2 and scan API endpoints.

## 4.4 Malware scanning

- Pluggable scanner interface in the worker. Adapters planned: VirusTotal (hash lookup first, upload only if unknown and licence allows), ClamAV daemon (self-hosted, no data leaves).
- Results stored in `security_scans`. A `malicious` verdict flags the artifact by trigger. `suspicious` blocks distribution until a moderator clears it with a new scan.
- Re-scans are scheduled for published artifacts (signatures improve over time).

## 4.5 Authorization layers

1. Edge: Cloudflare WAF and rate limits.
2. Next.js handler: zod validation, session check, role check from the database.
3. Postgres RLS on every table (RLS is enabled and forced; tests assert no table is missing it).
4. Column privileges for sensitive columns.
5. Security-definer functions with `set search_path = ''` and explicit role checks for privileged operations.
6. Database constraints that make unsafe states unrepresentable (for example an unverified, published artifact with a stored binary).

## 4.6 Secrets and configuration

- All secrets in environment variables, validated at startup with zod (`web/src/lib/env.ts`). Missing optional integrations degrade to a clear "not configured" state, never to fake data.
- Public variables: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `NEXT_PUBLIC_SITE_URL`. Everything else is server-only.
- The service-role key lives only in the web server environment and is not used by the worker. The worker uses its own Postgres login role with limited grants.
- CI runs secret scanning (gitleaks) and dependency audit.

## 4.7 HTTP hardening

- Content Security Policy with `default-src 'self'`, explicit Supabase and media origins, `frame-ancestors 'none'`, `object-src 'none'`.
- `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy` denying camera, microphone and geolocation.
- Cookies: HTTP-only, `Secure`, `SameSite=Lax` (Supabase SSR defaults).
- Same-origin check on state-changing requests that use cookie auth.

## 4.8 Audit and takedown

- `audit_logs` records role changes, rights decisions, publication changes, downloads issued, and moderation decisions. It is append-only (update and delete are blocked by trigger for all roles).
- A copyright report sets the artifact to non-distributable pending review (planned in M4). A public takedown contact address will be listed on the site.
