-- The safety watch cannot rely on GitHub's scheduler any more (C3.4, duty 6).
--
-- `report-watch.yml` is scheduled hourly at :23 and has never run on its own. The
-- trigger is correct and the workflow is `active`, but GitHub's scheduler for this
-- repository runs crons 12–15 hours late: `deploy-health` (06:17) last started at
-- 19:03, `schema-drift` (05:43) at 17:27, and the 2026-12-01 occurrences of both had
-- still not run by 19:46. An hourly cron cannot survive a delay longer than an hour:
-- each occurrence is superseded by the next before it is dispatched, so zero hourly
-- runs exist while the daily ones only appear because their next slot is 24 hours away.
--
-- Nothing in the repository causes that, and no repository setting fixes it. The clock
-- moves here instead: pg_cron fires every hour at :07 and, only when a report is
-- actually waiting, asks GitHub to run the workflow through `workflow_dispatch`. All
-- the issue logic stays in the workflow; only the trigger changes. A dispatched run is
-- a normal queue entry, not a scheduled one, so it starts in seconds (the 2026-12-01
-- drill measured 9 s from dispatch to issue).
--
-- The GitHub token is not stored here: it is read from Supabase Vault under the name
-- `github_report_watch_token`. Until that secret exists the job records `no_token`
-- (once every six hours, not every hour) instead of failing silently, which is what
-- `public.report_watch_dispatch_health` reports.

create extension if not exists pg_net;

create table if not exists public.report_watch_dispatches (
  id bigint generated always as identity primary key,
  dispatched_at timestamptz not null default now(),
  waiting integer not null,
  status text not null check (status in ('dispatched', 'no_token')),
  detail text,
  request_id bigint
);

comment on table public.report_watch_dispatches is
  'One row per hourly report-watch dispatch attempt: how many reports were waiting, whether GitHub was asked to run the workflow, and the pg_net request id. No report content, no account id.';

-- Closed by default: the operator and the cron job read it as the owner; the public
-- health view below is the only surface that leaves the database.
alter table public.report_watch_dispatches enable row level security;

create index if not exists report_watch_dispatches_recent
  on public.report_watch_dispatches (dispatched_at desc);

/**
 * Ask GitHub to run the report watch, but only when it has something to report.
 *
 * Idle hours cost nothing: no dispatch, no Actions minutes, no row. The 45-minute
 * guard means one dispatch per hour even if the job is fired twice, and it also keeps
 * a retry from stacking on a run that is still starting.
 */
create or replace function public.dispatch_report_watch()
returns text
language plpgsql
security definer
set search_path = public, net, vault
as $$
declare
  waiting integer;
  token text;
  last_sent timestamptz;
  request_id bigint;
begin
  select unreviewed into waiting from public.report_queue_health;
  waiting := coalesce(waiting, 0);
  if waiting = 0 then
    return 'idle';
  end if;

  select max(dispatched_at) into last_sent
  from public.report_watch_dispatches
  where status = 'dispatched';
  if last_sent is not null and last_sent > now() - interval '45 minutes' then
    return 'recent';
  end if;

  select decrypted_secret into token
  from vault.decrypted_secrets
  where name = 'github_report_watch_token'
  limit 1;

  if token is null or length(trim(token)) = 0 then
    -- Loud but not hourly-noisy: one row per six hours while the secret is missing.
    if not exists (
      select 1 from public.report_watch_dispatches
      where status = 'no_token' and dispatched_at > now() - interval '6 hours'
    ) then
      insert into public.report_watch_dispatches (waiting, status, detail)
      values (waiting, 'no_token', 'vault secret github_report_watch_token is not set');
    end if;
    return 'no_token';
  end if;

  select net.http_post(
    url := 'https://api.github.com/repos/megsworkresources-cmd/kryla-dobra-vnutrishnoho-svitu/actions/workflows/report-watch.yml/dispatches',
    body := jsonb_build_object('ref', 'main'),
    headers := jsonb_build_object(
      'Authorization', 'Bearer ' || token,
      'Accept', 'application/vnd.github+json',
      'Content-Type', 'application/json',
      'User-Agent', 'tykhe-mistse-report-watch'
    ),
    timeout_milliseconds := 5000
  ) into request_id;

  insert into public.report_watch_dispatches (waiting, status, detail, request_id)
  values (waiting, 'dispatched', 'workflow_dispatch requested', request_id);

  return 'dispatched';
end;
$$;

comment on function public.dispatch_report_watch() is
  'Hourly trigger for report-watch.yml. Returns idle, recent, no_token or dispatched. Reads the queue aggregate only and never report content.';

-- The app and anonymous callers never dispatch; only the cron job (as postgres) may.
revoke all on function public.dispatch_report_watch() from public;
revoke all on function public.dispatch_report_watch() from anon;
revoke all on function public.dispatch_report_watch() from authenticated;

/**
 * What the hourly trigger has been doing, without exposing the token or any report.
 * The daily check reads this with the publishable key, like `report_queue_health`.
 */
create or replace view public.report_watch_dispatch_health as
select
  (select unreviewed from public.report_queue_health) as waiting,
  (select count(*) from public.report_watch_dispatches
    where status = 'dispatched' and dispatched_at > now() - interval '24 hours') as dispatches_24h,
  (select max(dispatched_at) from public.report_watch_dispatches
    where status = 'dispatched') as last_dispatch_at,
  (select status from public.report_watch_dispatches
    order by dispatched_at desc limit 1) as last_status,
  (select dispatched_at from public.report_watch_dispatches
    order by dispatched_at desc limit 1) as last_attempt_at,
  (select detail from public.report_watch_dispatches
    order by dispatched_at desc limit 1) as last_detail;

comment on view public.report_watch_dispatch_health is
  'Last hourly dispatch and its outcome: whether the secret is missing, whether GitHub was asked, and how many reports were waiting. No content, no account id, no token.';

grant select on public.report_watch_dispatch_health to anon, authenticated;

-- Every hour at :07, away from the retention purge (:13) and the workflow's own :23.
do $$
begin
  if exists (select 1 from cron.job where jobname = 'report-watch-dispatch') then
    perform cron.unschedule('report-watch-dispatch');
  end if;
  perform cron.schedule(
    'report-watch-dispatch',
    '7 * * * *',
    $cron$select public.dispatch_report_watch()$cron$
  );
end
$$;
