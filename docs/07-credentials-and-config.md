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
| 7 | Cloudflare R2 buckets `quarantine`, `artifacts`, `media` | worker, web | Cloudflare dashboard > R2 | Uploads and distribution |
| 8 | R2 account ID, access key ID and secret (one token for web, one for worker) | web, worker | R2 > Manage API tokens | Uploads and distribution |
| 9 | Public media domain for the `media` bucket | web (`NEXT_PUBLIC_MEDIA_ORIGIN`) | R2 bucket > Custom domain | Icons and screenshots |
| 10 | VirusTotal API key or a ClamAV host | worker | virustotal.com (paid plan for commercial use) or self-hosted ClamAV | Malware scanning (M6) |
| 11 | Hosting: Vercel project (web) and Fly.io or Railway (worker) | | provider dashboards | Deployment |
| 12 | Domain name and DNS | | registrar, Cloudflare | Production |
| 13 | Takedown contact address | `web/src/config/site.ts` | your mailbox | Launch (currently a placeholder) |
| 14 | First admin account | database | sign in once, then run the SQL in `05-infrastructure-deployment.md` 5.3 step 4 | Moderation |

## Decisions that are yours

- Product name. See `01-system-architecture.md` 1.5. The name is set in one place, `web/src/config/site.ts`.
- Whether the GitHub repository is private or public.
- Hosting providers, if you prefer others to the defaults.
