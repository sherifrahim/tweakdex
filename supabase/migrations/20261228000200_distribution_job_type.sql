-- Milestone 7: a job type for moving a verified package from quarantine to the artifacts bucket.
-- On its own migration because a new enum value cannot be used in the transaction that adds it.
alter type public.job_type add value if not exists 'artifact_promote';
