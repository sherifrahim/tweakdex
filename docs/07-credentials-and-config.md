# 7. Credentials and configuration you need to supply

Nothing below is committed. Each item is read from environment variables or set in a provider dashboard.
None of it needs a paid Apple Developer account.

| # | What | Used by | Where to get it | Needed for |
| --- | --- | --- | --- | --- |
| 1 | Supabase project URL and publishable key | web (`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`) | supabase.com, Project Settings > API Keys | Everything live. Received Dec 27 |
| 2 | Supabase secret key (sb_secret_...) | web server only (`SUPABASE_SERVICE_ROLE_KEY`) | same page | Uploads, downloads, job enqueueing (M6, M7) |
| 3 | Worker database password | worker (`DATABASE_URL`) | you choose it, then run `supabase/roles/worker_role.sql` | Worker (M5, M6) |
| 4 | Supabase Auth settings: site URL and redirect URL `https://<your-domain>/auth/callback` | Supabase dashboard | Authentication > URL Configuration | Sign-in |
| 5 | GitHub OAuth app client ID and secret | Supabase dashboard | github.com/settings/developers, callback `https://<ref>.supabase.co/auth/v1/callback` | "Continue with GitHub" |
| 6 | SMTP provider credentials | Supabase dashboard | Resend, Postmark or similar | Reliable magic-link email |
| 7 | Cloudflare R2 buckets `quarantine`, `artifacts`, `media`, with a CORS rule on `quarantine` allowing `PUT` from the site origin and headers `content-type`, `x-amz-checksum-sha256` | worker, web | Cloudflare dashboard > R2 | Uploads and distribution |
| 8 | R2 S3 API endpoint, access key ID and secret (one token for web, one for worker, each limited to `quarantine` and `artifacts`) | web and worker: `S3_ENDPOINT_URL` (`https://<account id>.r2.cloudflarestorage.com`), `S3_REGION=auto`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_BUCKET_QUARANTINE`, `S3_BUCKET_ARTIFACTS`; worker also `STORAGE_BACKEND=s3` | R2 > Manage API tokens | Uploads and distribution (M7 code is built; without these, upload and download routes answer 503 `not_configured`) |
| 9 | Public media domain for the `media` bucket | web (`NEXT_PUBLIC_MEDIA_ORIGIN`) | R2 bucket > Custom domain | Icons and screenshots |
| 10 | ClamAV host (`CLAMAV_HOST`) and/or VirusTotal API key | worker | self-hosted clamd, or virustotal.com (hash lookups only; paid plan for commercial use) | Malware scanning. Without one, scan jobs fail with `no_scanner` and nothing is ever marked clean |
| 11 | Hosting: Vercel project (web) and Fly.io or Railway (worker) | | provider dashboards | Deployment |
| 12 | Domain name and DNS | | registrar, Cloudflare | Production |
| 13 | Takedown contact address | `web/src/config/site.ts` | your mailbox | Launch (currently a placeholder) |
| 14 | First admin account | database | sign in once, then run the SQL in `05-infrastructure-deployment.md` 5.3 step 4 | Moderation (the /admin area) |
| 15 | SMTP account for digests (can reuse item 6) | worker: `SMTP_HOST`, `SMTP_PORT`, `SMTP_USERNAME`, `SMTP_PASSWORD`, `SMTP_FROM`, `TWEAKDEX_SITE_URL` | Resend, Postmark or similar (SMTP credentials) | Email digests (M8). Built; sends nothing until these are set |
| 16 | VAPID key pair and contact address | public key: web `NEXT_PUBLIC_VAPID_PUBLIC_KEY`; private key and contact: worker `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` (`mailto:` address) | generate once with `npx web-push generate-vapid-keys` | Web push (M8). Built; nothing is sent until these are set |
| 17 | Access list for the private-site wall | web server only (`ALLOWED_EMAILS`, comma-separated, case-insensitive) | your own email address(es), set in the host's environment settings | Seeing anything. Every page and API route needs a signed-in account on this list. Empty or unset means nobody gets in |

## The private-site wall

While Tweakdex is private, `web/src/proxy.ts` sends every request except the sign-in flow
(`/sign-in`, `/auth/callback`, `/auth/sign-out`), `/access-denied` and build assets through
`ALLOWED_EMAILS`. Signed-out visitors go to sign-in (API routes answer 401). A signed-in account
that is not on the list is signed out and sent to `/access-denied` (API routes answer 403).
The same check runs again on the server: `getCurrentUser` treats such accounts as signed out,
`requireSupabase` refuses them in every API route, and the root layout renders nothing private
without an allowed session. The sign-in form only sends links to listed addresses and replies the
same way for any address, and the auth callback signs out any other account, GitHub included.

To stop accounts being created at all, also turn off new user sign-ups in the Supabase dashboard's
Authentication settings, after your own account exists.
The wall hides the website. Catalogue rows that RLS makes public can still be read from the
Supabase API with the publishable key.

## Decisions that are yours

- Product name. See `01-system-architecture.md` 1.5. The name is set in one place, `web/src/config/site.ts`.
- Whether the GitHub repository is private or public.
- Hosting providers, if you prefer others to the defaults.
