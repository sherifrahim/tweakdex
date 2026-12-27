# 5. Infrastructure and deployment plan

## 5.1 Environments

| Environment | Web | Database | Storage | Worker |
| --- | --- | --- | --- | --- |
| local | `npm run dev` | Supabase CLI local stack, or plain Postgres 16 for schema tests | R2 dev bucket or MinIO | `python -m worker` against local DB |
| preview | Vercel preview per PR | Supabase branch or a staging project | R2 staging buckets | none (jobs stay queued) |
| production | Vercel (or Cloudflare Workers via OpenNext) | Supabase production project | R2 production buckets | container on Fly.io or Railway |

None of this requires an Apple Developer account. The platform never signs code.

## 5.2 External services and credentials you must supply

| Item | Where it goes | Notes |
| --- | --- | --- |
| Supabase project (URL, anon key, service-role key) | web env | Create at supabase.com. Enable email auth and set the site URL and redirect URLs. |
| Postgres connection string for a `worker` login role | worker env | Created by `supabase/roles/worker_role.sql` with a password you choose. |
| GitHub OAuth app (client ID and secret) | Supabase Auth settings | Callback: `https://<project>.supabase.co/auth/v1/callback`. |
| Cloudflare account, R2 buckets `quarantine`, `artifacts`, `media` | Cloudflare dashboard | |
| R2 access key ID and secret (S3 API token scoped to the three buckets) | web env (presign only) and worker env | Use separate tokens for web and worker. |
| R2 account ID and public media domain | web env | Custom domain for `media`. |
| VirusTotal API key (or a ClamAV host) | worker env | Free tier has low rate limits. Commercial use needs a paid plan. |
| Hosting accounts (Vercel and Fly.io or Railway) | | |
| Domain name and DNS on Cloudflare | | See the naming note in `01-system-architecture.md`. |
| SMTP provider for auth emails (for example Resend or Postmark) | Supabase Auth settings | Supabase's built-in sender is rate limited and only for testing. |

Copy `web/.env.example` to `web/.env.local` and `worker/.env.example` to `worker/.env`.

## 5.3 Database deployment

1. `supabase link --project-ref <ref>`
2. `supabase db push` applies `supabase/migrations/` in order.
3. Run `supabase/roles/worker_role.sql` once as the `postgres` user, with the worker password.
4. Promote your own account: `update public.profiles set role = 'admin' where id = '<your auth user id>';` run as `postgres` (the role trigger allows the database owner).
5. Seed categories: `supabase/seed.sql` (also applied by `supabase db reset` locally).

Migrations are forward-only. Each migration is tested in CI against Postgres 16 with the Supabase auth shim (`supabase/tests/run.sh`).

## 5.4 Web deployment (Vercel)

1. Import the repository, root directory `web`.
2. Set env vars from `web/.env.example`.
3. Build command `npm run build`, Node 22.
4. Add the production URL to Supabase Auth redirect URLs.

## 5.5 Worker deployment

- `worker/Dockerfile` builds a slim, non-root image. Run with a read-only root filesystem, a tmpfs at `/tmp`, memory limit of 2 GiB and one CPU per instance to start.
- Scale horizontally. Job claiming is safe with several instances.
- A scheduler (Fly machines cron, or `pg_cron` in Supabase) enqueues due repository syncs every 5 minutes via `public.enqueue_due_repository_syncs()` (planned in M5).

## 5.6 CI (GitHub Actions)

`.github/workflows/ci.yml` runs on every push and pull request:

1. Web: install, typecheck, lint, unit tests, production build.
2. Database: start Postgres 16 service, apply migrations with the auth shim, run SQL tests.
3. Worker: install, run pytest.

Planned additions: gitleaks secret scan, Dependabot, Playwright smoke test against a preview deployment.

## 5.7 Backups and recovery

- Supabase daily backups (Pro plan for point-in-time recovery).
- R2 object versioning on `artifacts`. Binaries are always re-derivable from provenance for repository-sourced packages.

## 5.8 Observability

- Web: Vercel logs, plus structured server logs without personal data.
- Worker: JSON logs per job with job ID, duration and outcome. `ingestion_jobs` itself is the operational dashboard (failed jobs, retries) in the admin UI.
