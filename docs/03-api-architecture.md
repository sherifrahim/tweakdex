# 3. API architecture

## 3.1 Principles

- One versioned HTTP API under `/api/v1`, implemented as Next.js Route Handlers. The web UI and the future iOS companion app use the same API. Server Components may also read Postgres directly through the same RLS-bound client, which is equivalent in authority.
- Every request body, query string and path parameter is parsed with a zod schema before use. Unknown keys are rejected (`.strict()`).
- Authorization is checked twice: in the handler (role and ownership), and again by RLS in Postgres.
- Responses are JSON with a stable envelope:

```json
{ "data": { }, "meta": { "next_cursor": "..." } }
{ "error": { "code": "validation_failed", "message": "...", "issues": [ ] } }
```

- Error codes: `validation_failed` (400), `unauthenticated` (401), `forbidden` (403), `not_found` (404), `conflict` (409), `rate_limited` (429), `not_configured` (503), `internal` (500). Internal errors never include stack traces or database messages.
- Pagination is keyset (cursor) based, not offset based, so deep pages stay fast and stable while data changes.
- Write endpoints require `Content-Type: application/json` and a same-origin `Origin` header (CSRF defence for cookie auth). The companion app will use bearer tokens, which are not subject to CSRF.

## 3.2 Authentication

- Web: Supabase Auth session in HTTP-only cookies, refreshed by `proxy.ts`.
- Companion app: Supabase Auth with PKCE, `Authorization: Bearer <access_token>` on API calls. The same handler code reads either. When the header is present the proxy and `createSupabaseServerClient` use the token and ignore cookies, and `assertSameOrigin` lets the request through (a cross-site page cannot add the header without a CORS preflight, which is never allowed). The wall (`ALLOWED_EMAILS`) applies to bearer requests too.
- Staff-only endpoints call `requireRole('moderator' | 'admin')`, which loads the role from `profiles` on the server. Roles are never trusted from the client or from user-editable JWT metadata.

## 3.3 Endpoints

Status column: Built = implemented. Planned = designed, later milestone.

### Catalogue (public)

| Method | Path | Purpose | Status |
| --- | --- | --- | --- |
| GET | `/api/v1/apps` | Search and filter. Query: `q`, `category`, `rights`, `sort` (`relevance`, `updated`, `name`), `cursor`, `limit` (1 to 50) | Built |
| GET | `/api/v1/apps/{slug}` | App profile with categories, versions and published artifacts' public metadata | Built |
| GET | `/api/v1/categories` | All categories with app counts | Built |
| GET | `/api/v1/apps/{slug}/versions` | Version history, newest first. Query: `cursor`, `limit` (1 to 50, default 20). Keyset on (release date or record date, id) via `app_version_history()` | Built |
| GET | `/api/v1/repositories` | Active repositories | Built |
| GET | `/api/v1/repositories/{slug}` | Repository detail with its apps | Built |

### Personal library (authenticated)

| Method | Path | Purpose | Status |
| --- | --- | --- | --- |
| GET | `/api/v1/me` | Own profile | Built |
| PATCH | `/api/v1/me` | Update username, display name | Built |
| GET | `/api/v1/me/favorites` | Library | Built |
| PUT | `/api/v1/me/favorites/{appId}` | Add (idempotent) | Built |
| DELETE | `/api/v1/me/favorites/{appId}` | Remove (idempotent) | Built |
| GET | `/api/v1/me/notifications` | Version updates for library apps. Query: `before`, `unread`, `limit` | Built |
| POST | `/api/v1/me/notifications/read` | Mark the given ids, or all, as read | Built |
| GET | `/api/v1/me/notification-settings` | In-app on or off, email digest preference | Built |
| PUT | `/api/v1/me/notification-settings` | Update them | Built |
| POST | `/api/v1/me/push-subscriptions` | Save this browser's `PushSubscription.toJSON()`. Only major push services are accepted | Built |
| DELETE | `/api/v1/me/push-subscriptions` | Body `endpoint`. Remove one of the caller's subscriptions | Built |

### Community (authenticated)

| Method | Path | Purpose | Status |
| --- | --- | --- | --- |
| POST | `/api/v1/submissions` | Create submission with claimed rights and evidence | Built |
| GET | `/api/v1/submissions` | Own submissions | Built |
| DELETE | `/api/v1/submissions/{id}` | Withdraw an own submission not yet in review | Built |
| POST | `/api/v1/uploads` | Body `submission_id`, `sha256`, `size_bytes`. Records the package in quarantine (`request_upload()`) and answers with a 15-minute presigned PUT whose signature covers Content-Length and `x-amz-checksum-sha256` | Built |
| POST | `/api/v1/uploads/{id}/complete` | Checks the object is in quarantine with the declared size, then `complete_upload()` queues inspection | Built |
| POST | `/api/v1/reports` | Report an app or artifact | Built |

### Distribution

| Method | Path | Purpose | Status |
| --- | --- | --- | --- |
| GET | `/api/v1/artifacts/{id}/download` | `authorize_download()` (gate, 60 per hour per user, records the download), then 302 to a 5-minute presigned GET | Built |

### Moderation and admin (moderator or admin)

| Method | Path | Purpose | Status |
| --- | --- | --- | --- |
| GET | `/api/v1/admin/queue` | Pending submissions, flagged artifacts, open reports | Built |
| POST | `/api/v1/admin/submissions/{id}/decision` | Approve or reject with notes | Built |
| POST | `/api/v1/admin/apps/{id}/rights` | Set and verify rights status with evidence | Built |
| POST | `/api/v1/admin/apps/{id}/listing` | Listing status (pending, approved, rejected, removed) and featuring | Built |
| POST | `/api/v1/admin/reports/{id}` | Triage, resolve or dismiss with notes | Built |
| POST | `/api/v1/admin/repositories/{id}/review` | Approve, pause or reject a repository | Built |
| POST | `/api/v1/admin/artifacts/{id}/publish` | Body `app_version_id`, `rights_status`, `notes`. `publish_artifact()` checks the gate as it will stand after promotion and queues `artifact_promote` | Built |
| POST | `/api/v1/admin/artifacts/{id}/takedown` | Body `reason`. Withdraws at once and queues a purge | Built |
| POST | `/api/v1/admin/apps/{id}/takedown` | Body `reason`, optional `report_id`. Removes the app, withdraws and purges its packages, resolves the report | Built |
| POST | `/api/v1/admin/repositories/{id}/sync` | Enqueue a sync now | Built |
| PATCH | `/api/v1/admin/users/{id}/role` | Change role (admin only) | Built |
| GET | `/api/v1/admin/audit` | Audit log (admin only) | Built |

### Health

| Method | Path | Purpose | Status |
| --- | --- | --- | --- |
| GET | `/api/health` | Liveness and whether Supabase is configured. No secrets. | Built |

## 3.4 Worker interface

The worker has no inbound API. The contract between web and worker is the `ingestion_jobs` table:

- Web (staff or server code) inserts jobs through `public.enqueue_job(type, repository_id, artifact_id, payload)`, a security-definer function that checks the caller is staff or the service role, and deduplicates active jobs per target.
- Worker claims with:

```sql
update ingestion_jobs set status = 'running', locked_at = now(), locked_by = $1, attempts = attempts + 1
where id = (
  select id from ingestion_jobs
  where status = 'queued' and run_after <= now()
  order by priority desc, run_after
  for update skip locked
  limit 1
)
returning *;
```

- Failure sets `status = 'queued'` with exponential backoff in `run_after` until `max_attempts`, then `failed`.
- A janitor step re-queues `running` jobs whose `locked_at` is older than the job timeout (crashed worker).

Staff errors raised by the moderation functions carry hint `tweakdex`; their messages are written for people and are passed through. All other database errors are mapped to generic messages.

The web UI uses server actions for the same commands (`web/src/app/admin/actions.ts`). Each action checks the role again, and Postgres checks it a third time.

## 3.5 Rate limiting

- Edge: Cloudflare WAF rate-limit rules on `/api/v1/*` and stricter rules on auth and download routes.
- Application: per-user limits on submissions, uploads and reports enforced in Postgres (count in the last hour inside the security-definer function), so limits hold even if the edge rule is bypassed.
