-- Makes a silently failing purge visible (C3.6.7 follow-up). pg_cron runs the delete
-- inside the database, which is why it needs no password — but it also means a failure
-- had nowhere to show up: `cron.job_run_details` exists, yet nobody reads it, and the
-- daily workflow no longer performs the delete.
--
-- So the job now calls `public.run_report_retention(90)` instead of the purge function
-- directly. That wrapper runs the purge, then records the outcome — status, time, how
-- many rows went, how many are still waiting for review, and the error text when it
-- failed — in `public.report_retention_runs`. A failure is caught and recorded rather
-- than thrown, so the row exists whether or not the delete worked.
--
-- What a person or an alarm can read without any database password:
--   select * from public.report_retention_health;   -- last run only: status, time, window
-- That view is deliberately narrow. The table itself carries counts and error text and
-- is readable only through the dashboard or the service role; `anon` and `authenticated`
-- have no grant on it and never see a row. `scripts/retention-health.mjs` reads the view
-- with the publishable key the app already ships, so the daily workflow still needs no
-- secret to notice that the purge stopped working.
--
-- The wrapper is not callable by the app either: `anon` and `authenticated` have no
-- EXECUTE, exactly like the purge function it wraps.

begin;

create table if not exists public.report_retention_runs (
  id uuid primary key default gen_random_uuid(),
  ran_at timestamptz not null default now(),
  status text not null check (status in ('ok', 'failed')),
  retain_days integer not null,
  deleted integer,
  unreviewed integer,
  oldest_unreviewed_days integer,
  error text
);

comment on table public.report_retention_runs is
  'One row per scheduled report purge: what it deleted, what is still waiting for review, and the error when it failed. Read publicly only through report_retention_health.';

create index if not exists report_retention_runs_ran_at_idx
  on public.report_retention_runs (ran_at desc);

alter table public.report_retention_runs enable row level security;

revoke all on public.report_retention_runs from anon;
revoke all on public.report_retention_runs from authenticated;

-- Runs the purge and records what happened. A purge error is recorded, not raised, so
-- the row survives the failure it describes; an error in the bookkeeping itself still
-- fails the job, which is visible in cron.job_run_details.
create or replace function public.run_report_retention(p_retain_days integer)
returns text
language plpgsql
security definer
set search_path = ''
as $$
DECLARE
  removed integer;
  pending integer;
  oldest integer;
  outcome text := 'ok';
  failure text;
BEGIN
  BEGIN
    removed := public.purge_reviewed_ai_reports(p_retain_days);
  EXCEPTION WHEN OTHERS THEN
    outcome := 'failed';
    failure := SQLERRM;
    removed := NULL;
  END;

  SELECT
    count(*) FILTER (WHERE reviewed_at IS NULL)::integer,
    coalesce(
      floor(
        extract(epoch FROM now() - min(created_at) FILTER (WHERE reviewed_at IS NULL)) / 86400
      )::integer,
      0
    )
  INTO pending, oldest
  FROM public.ai_reports;

  INSERT INTO public.report_retention_runs (
    status, retain_days, deleted, unreviewed, oldest_unreviewed_days, error
  )
  VALUES (outcome, p_retain_days, removed, pending, oldest, failure);

  RETURN outcome;
END;
$$;

revoke all on function public.run_report_retention(integer) from public;
revoke all on function public.run_report_retention(integer) from anon;
revoke all on function public.run_report_retention(integer) from authenticated;

comment on function public.run_report_retention(integer) is
  'Purges reviewed reports older than p_retain_days and records the run in report_retention_runs. Not executable by anon or authenticated.';

-- The only thing readable without a password: when the last run happened and whether it
-- worked. The view runs as its owner, so it can read a table that anon cannot.
create or replace view public.report_retention_health as
select
  runs.status as last_status,
  runs.ran_at as last_ran_at,
  runs.retain_days
from public.report_retention_runs runs
order by runs.ran_at desc
limit 1;

comment on view public.report_retention_health is
  'Last scheduled report purge: status, time and window. Public by design so a check can notice a failure without the database password; contains no report content.';

grant select on public.report_retention_health to anon;
grant select on public.report_retention_health to authenticated;

-- Point the existing job at the wrapper. `cron.schedule` updates a job of the same name,
-- so the daily 04:13 slot is kept and no second job is created.
select cron.schedule(
  'purge-reviewed-ai-reports',
  '13 4 * * *',
  'select public.run_report_retention(90)'
);

commit;
