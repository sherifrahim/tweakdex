-- Cover the remaining foreign keys with indexes (Supabase performance advisor 0001).
-- Keeps cascades and set-null updates from scanning these tables when a profile, app,
-- artifact or repository is deleted.

create index apps_rights_verified_by_idx on public.apps (rights_verified_by);
create index reports_handled_by_idx on public.reports (handled_by);
create index submissions_app_idx on public.submissions (app_id);
create index submissions_artifact_idx on public.submissions (artifact_id);
create index submissions_repository_idx on public.submissions (repository_id);
create index submissions_reviewer_idx on public.submissions (reviewer_id);
