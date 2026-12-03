-- Production verification on a real clock.
--
-- `deploy-health.yml` verifies production on every push and on a daily 06:17 schedule. The
-- push runs are punctual, so a merge is checked within minutes — but anything that breaks
-- while nothing is being pushed (a rollback, an expired certificate, a Supabase Site URL
-- change, the video origin, a Lovable re-sync) goes unverified until the next push, and the
-- daily schedule cannot cover the gap: GitHub's scheduler for this repository runs crons
-- 12–20 hours late. The 06:17 runs of 2026-12-01 and 2026-12-02 landed at 17:27 and 02:13,
-- and crons that ask for more than one run a day are collapsed to roughly one:
-- `signup-watch` (hourly at :27) has two runs in 47 hours, 20 hours apart, and
-- `report-watch` (hourly at :23) two, 21.7 hours apart.
--
-- pg_cron fires every hour at :47 and asks GitHub to run the workflow through
-- `workflow_dispatch`. A dispatched run is a normal queue entry rather than a scheduled one,
-- so it starts in seconds (the 2026-12-01 report drill measured 9 s from dispatch to issue).
--
-- Unlike `dispatch_report_watch()` there is nothing to gate on: the report watch can wait for
-- a report, but this check has to look when nothing is known to be wrong — that is the whole
-- point of it — so every hour dispatches a run. The 45-minute guard only stops a double fire
-- from stacking two runs on the same checks.
--
-- The GitHub token is not stored here: it is read from Supabase Vault as
-- `github_deploy_health_token`, or failing that the token the report watch uses
-- (`github_report_watch_token`) — same repository, same "Actions: write" permission, so one
-- secret can serve both. Until one of them exists the job records `no_token` instead of
-- failing silently, once every six hours rather than every hour, and production keeps being
-- checked only on push. `public.deploy_health_dispatch_health` is what
-- `scripts/deploy-health-dispatch-health.mjs` reports.

create extension if not exists pg_net;

create table if not exists public.deploy_health_dispatches (
  id bigint generated always as identity primary key,
  dispatched_at timestamptz not null default now(),
  status text not null check (status in ('dispatched', 'no_token')),
  detail text,
  request_id bigint
);

comment on table public.deploy_health_dispatches is
  'One row per hourly deploy-health dispatch attempt: whether GitHub was asked to run the workflow and the pg_net request id. No page content, no account data.';

-- Closed by default: the operator and the cron job read it as the owner; the public health
-- view below is the only surface that leaves the database.
alter table public.deploy_health_dispatches enable row level security;

create index if not exists deploy_health_dispatches_recent
  on public.deploy_health_dispatches (dispatched_at desc);

/**
 * Ask GitHub to run the production health check, once per hour.
 *
 * The token's absence is recorded, not swallowed: a job that cannot dispatch is the failure
 * this table exists to make visible.
 */
create or replace function public.dispatch_deploy_health()
returns text
language plpgsql
security definer
set search_path = public, net, vault
as $$
declare
  token text;
  last_sent timestamptz;
  request_id bigint;
begin
  select max(dispatched_at) into last_sent
  from public.deploy_health_dispatches
  where status = 'dispatched';
  if last_sent is not null and last_sent > now() - interval '45 minutes' then
    return 'recent';
  end if;

  select decrypted_secret into token
  from vault.decrypted_secrets
  where name in ('github_deploy_health_token', 'github_report_watch_token')
  order by (name = 'github_deploy_health_token') desc
  limit 1;

  if token is null or length(trim(token)) = 0 then
    -- Loud but not hourly-noisy: one row per six hours while no token exists.
    if not exists (
      select 1 from public.deploy_health_dispatches
      where status = 'no_token' and dispatched_at > now() - interval '6 hours'
    ) then
      insert into public.deploy_health_dispatches (status, detail)
      values (
        'no_token',
        'no Vault secret github_deploy_health_token or github_report_watch_token'
      );
    end if;
    return 'no_token';
  end if;

  select net.http_post(
    url := 'https://api.github.com/repos/megsworkresources-cmd/kryla-dobra-vnutrishnoho-svitu/actions/workflows/deploy-health.yml/dispatches',
    body := jsonb_build_object('ref', 'main'),
    headers := jsonb_build_object(
      'Authorization', 'Bearer ' || token,
      'Accept', 'application/vnd.github+json',
      'Content-Type', 'application/json',
      'User-Agent', 'tykhe-mistse-deploy-health'
    ),
    timeout_milliseconds := 5000
  ) into request_id;

  insert into public.deploy_health_dispatches (status, detail, request_id)
  values ('dispatched', 'workflow_dispatch requested', request_id);

  return 'dispatched';
end;
$$;

comment on function public.dispatch_deploy_health() is
  'Hourly trigger for deploy-health.yml. Returns recent, no_token or dispatched. Reads the Vault token only and never any site content.';

-- The app and anonymous callers never dispatch; only the cron job (as postgres) may.
revoke all on function public.dispatch_deploy_health() from public;
revoke all on function public.dispatch_deploy_health() from anon;
revoke all on function public.dispatch_deploy_health() from authenticated;

/**
 * What the hourly trigger has been doing, without exposing the token or any page content.
 *
 * Unlike `report_watch_dispatch_health` this has no idle state: a stale `last_dispatch_at`
 * is always a problem, because production is then only checked on push.
 */
create or replace view public.deploy_health_dispatch_health as
select
  (select count(*) from public.deploy_health_dispatches
    where status = 'dispatched' and dispatched_at > now() - interval '24 hours') as dispatches_24h,
  (select max(dispatched_at) from public.deploy_health_dispatches
    where status = 'dispatched') as last_dispatch_at,
  (select status from public.deploy_health_dispatches
    order by dispatched_at desc limit 1) as last_status,
  (select dispatched_at from public.deploy_health_dispatches
    order by dispatched_at desc limit 1) as last_attempt_at,
  (select detail from public.deploy_health_dispatches
    order by dispatched_at desc limit 1) as last_detail;

comment on view public.deploy_health_dispatch_health is
  'Last hourly deploy-health dispatch and its outcome: whether a token is missing, whether GitHub was asked, and how often in the last day. No content, no account data, no token.';

grant select on public.deploy_health_dispatch_health to anon, authenticated;

-- Every hour at :47, clear of the report watch (:07), its workflow (:23), the retention purge
-- (:13), the sign-up watch (:27) and this workflow's own 06:17 schedule.
do $$
begin
  if exists (select 1 from cron.job where jobname = 'deploy-health-dispatch') then
    perform cron.unschedule('deploy-health-dispatch');
  end if;
  perform cron.schedule(
    'deploy-health-dispatch',
    '47 * * * *',
    $cron$select public.dispatch_deploy_health()$cron$
  );
end
$$;
