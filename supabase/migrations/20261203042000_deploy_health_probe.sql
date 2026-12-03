-- Production verification on a real clock, without a GitHub token.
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
-- The earlier design asked GitHub to run the workflow through `workflow_dispatch`, which
-- needs an "Actions: write" token in Vault. Vault has never held one (`select name from
-- vault.secrets` returns no rows, and RLS is off on that table, so this is authoritative
-- rather than a permissions artifact), so that job recorded `no_token` every six hours and
-- production was in fact still checked only on push.
--
-- This probe needs no secret at all: both endpoints are public. Every hour at :47 it fires
-- two pg_net GETs — production's `/version.json` and main's head from GitHub's public API —
-- and inserts one `pending` row with their request ids. A second job at */5 settles the
-- answers into that row: `in_sync` when the live commit is main's head, `behind` when it is
-- not, `unreachable` when production did not answer with a commit, and `unknown` when
-- GitHub's API could not be read (an unauthenticated caller gets 60 requests an hour per
-- IP, which one request an hour does not approach, but a shared egress IP can).
--
-- What it covers: "is the live site the commit main says it is", every hour, for free and
-- without a credential. What it does not: it is not `verify-deploy.mjs`. The privacy copy,
-- sitemap, auth redirects, worker headers and video ranges still need the workflow, which
-- keeps running on every push and on its daily schedule.

create extension if not exists pg_net;

create table if not exists public.deploy_health_probes (
  id bigint generated always as identity primary key,
  fired_at timestamptz not null default now(),
  production_request_id bigint,
  main_request_id bigint,
  settled_at timestamptz,
  status text not null check (
    status in ('pending', 'in_sync', 'behind', 'unreachable', 'unknown')
  ),
  production_http integer,
  github_http integer,
  deployed_commit text,
  main_commit text,
  main_committed_at timestamptz,
  detail text
);

comment on table public.deploy_health_probes is
  'One row per hourly production probe: the commit /version.json named, main''s head from GitHub''s public API, and whether they matched. Two public commit shas and an HTTP status; no page content, no account data, no token.';

-- Closed by default: the cron job writes and reads it as the owner; the aggregate view
-- below is the only surface that leaves the database.
alter table public.deploy_health_probes enable row level security;

create index if not exists deploy_health_probes_recent
  on public.deploy_health_probes (fired_at desc);

/**
 * Ask production and GitHub what commit they are on, once per hour.
 *
 * The row is written first so a request that never gets an id is still visible as a probe
 * that fired without answering, rather than vanishing.
 */
create or replace function public.fire_deploy_health_probe()
returns bigint
language plpgsql
security definer
set search_path = public, net
as $body$
declare
  probe_id bigint;
begin
  insert into public.deploy_health_probes (status) values ('pending')
  returning id into probe_id;

  update public.deploy_health_probes
  set production_request_id = net.http_get(
    -- The cache buster is what stops a cached copy from reporting an older commit.
    url := 'https://kryla-dobra-vnutrishnoho-svitu.vercel.app/version.json'
      || '?deploy-check=' || extract(epoch from clock_timestamp())::bigint,
    headers := jsonb_build_object(
      'Cache-Control', 'no-cache',
      'User-Agent', 'tykhe-mistse-deploy-health'
    ),
    timeout_milliseconds := 10000
  )
  where id = probe_id;

  update public.deploy_health_probes
  set main_request_id = net.http_get(
    -- Public, unauthenticated: the repository is public, so no token is involved.
    url := 'https://api.github.com/repos/megsworkresources-cmd/kryla-dobra-vnutrishnoho-svitu/commits/main',
    headers := jsonb_build_object(
      'Accept', 'application/vnd.github+json',
      'X-GitHub-Api-Version', '2022-11-28',
      'User-Agent', 'tykhe-mistse-deploy-health'
    ),
    timeout_milliseconds := 10000
  )
  where id = probe_id;

  return probe_id;
end;
$body$;

comment on function public.fire_deploy_health_probe() is
  'Hourly pg_net probe of production /version.json and GitHub commits/main. Returns the probe row id; no token, no page content.';

revoke all on function public.fire_deploy_health_probe() from public;
revoke all on function public.fire_deploy_health_probe() from anon;
revoke all on function public.fire_deploy_health_probe() from authenticated;

/**
 * Compare the answers and close the probe.
 *
 * pg_net stores every response in `net._http_response`; a probe is settled once both are
 * there, or, after two minutes, with whatever arrived — a production that never answers is
 * the failure this exists to name. The two responses are then deleted, because nothing else
 * reads them and the table would otherwise grow by two rows an hour forever.
 */
create or replace function public.settle_deploy_health_probes()
returns integer
language plpgsql
security definer
set search_path = public, net
as $body$
declare
  probe record;
  production_status integer;
  production_body text;
  github_status integer;
  github_body text;
  deployed text;
  head text;
  committed_at timestamptz;
  verdict text;
  note text;
  settled integer := 0;
begin
  for probe in
    select * from public.deploy_health_probes
    where settled_at is null
      and fired_at < now() - interval '15 seconds'
    order by fired_at
    limit 20
    for update skip locked
  loop
    production_status := null;
    production_body := null;
    github_status := null;
    github_body := null;

    if probe.production_request_id is not null then
      select r.status_code, r.content into production_status, production_body
      from net._http_response r
      where r.id = probe.production_request_id;
    end if;

    if probe.main_request_id is not null then
      select r.status_code, r.content into github_status, github_body
      from net._http_response r
      where r.id = probe.main_request_id;
    end if;

    -- pg_net answers in about a second; a minute of silence means the worker never did.
    if probe.fired_at > now() - interval '2 minutes'
       and (production_status is null or github_status is null) then
      continue;
    end if;

    deployed := null;
    if production_status = 200 then
      begin
        deployed := nullif(trim(production_body::jsonb ->> 'commit'), '');
      exception when others then
        deployed := null;
      end;
      if deployed is not null and deployed !~* '^[0-9a-f]{7,40}$' then
        deployed := null;
      end if;
    end if;

    head := null;
    committed_at := null;
    if github_status = 200 then
      begin
        head := nullif(trim(github_body::jsonb ->> 'sha'), '');
        committed_at := (github_body::jsonb #>> '{commit,committer,date}')::timestamptz;
      exception when others then
        head := null;
        committed_at := null;
      end;
      if head is not null and head !~* '^[0-9a-f]{7,40}$' then
        head := null;
      end if;
    end if;

    if production_status is distinct from 200 or deployed is null then
      verdict := 'unreachable';
      note := format(
        'production /version.json answered %s%s',
        coalesce(production_status::text, 'nothing'),
        case when production_body is null then '' else ' without a commit' end
      );
    elsif github_status is distinct from 200 or head is null then
      verdict := 'unknown';
      note := format(
        'GitHub commits/main answered %s%s',
        coalesce(github_status::text, 'nothing'),
        case when github_status in (403, 429) then ' (unauthenticated rate limit)' else '' end
      );
    elsif lower(head) like lower(deployed) || '%'
       or lower(deployed) like lower(head) || '%' then
      verdict := 'in_sync';
      note := null;
    else
      verdict := 'behind';
      note := format('production serves %s, main is %s', left(deployed, 7), left(head, 7));
    end if;

    update public.deploy_health_probes
    set settled_at = now(),
        status = verdict,
        production_http = production_status,
        github_http = github_status,
        deployed_commit = deployed,
        main_commit = head,
        main_committed_at = committed_at,
        detail = note
    where id = probe.id;

    delete from net._http_response
    where id in (probe.production_request_id, probe.main_request_id);

    settled := settled + 1;
  end loop;

  -- One row an hour is nothing next to the app's own data, but it still ages out.
  delete from public.deploy_health_probes where fired_at < now() - interval '30 days';

  return settled;
end;
$body$;

comment on function public.settle_deploy_health_probes() is
  'Compares an hourly probe''s two pg_net answers into in_sync, behind, unreachable or unknown, then deletes those responses. Returns how many probes it closed.';

revoke all on function public.settle_deploy_health_probes() from public;
revoke all on function public.settle_deploy_health_probes() from anon;
revoke all on function public.settle_deploy_health_probes() from authenticated;

/**
 * What the hourly probe found, without exposing page content or anything account-shaped.
 *
 * `last_status` is the last settled verdict, so a probe that is still in flight does not
 * hide the previous answer. Commits are public: the repository is public, which is why the
 * probe needs no token.
 */
create or replace view public.deploy_health_probe_health as
select
  (select count(*) from public.deploy_health_probes
    where fired_at > now() - interval '24 hours') as probes_24h,
  (select count(*) from public.deploy_health_probes
    where settled_at is not null and status = 'in_sync'
      and fired_at > now() - interval '24 hours') as in_sync_24h,
  (select count(*) from public.deploy_health_probes where settled_at is null) as pending,
  (select fired_at from public.deploy_health_probes
    order by fired_at desc limit 1) as last_probe_at,
  (select status from public.deploy_health_probes
    where settled_at is not null order by fired_at desc limit 1) as last_status,
  (select settled_at from public.deploy_health_probes
    where settled_at is not null order by fired_at desc limit 1) as last_checked_at,
  (select deployed_commit from public.deploy_health_probes
    where settled_at is not null order by fired_at desc limit 1) as last_deployed_commit,
  (select main_commit from public.deploy_health_probes
    where settled_at is not null order by fired_at desc limit 1) as last_main_commit,
  (select main_committed_at from public.deploy_health_probes
    where settled_at is not null order by fired_at desc limit 1) as last_main_committed_at,
  (select detail from public.deploy_health_probes
    where settled_at is not null order by fired_at desc limit 1) as last_detail;

comment on view public.deploy_health_probe_health is
  'Last settled hourly production probe and the day''s counts: whether production is main''s head, or why that is unknown. No content, no account data, no token.';

grant select on public.deploy_health_probe_health to anon, authenticated;

-- Every hour at :47, clear of the report watch (:07), its workflow (:23), the retention purge
-- (:13) and this workflow's own 06:17 schedule. The settle job is cheap and idles between
-- probes; five minutes is well inside the hour it has to answer in.
do $cron$
begin
  if exists (select 1 from cron.job where jobname = 'deploy-health-dispatch') then
    perform cron.unschedule('deploy-health-dispatch');
  end if;
  if exists (select 1 from cron.job where jobname = 'deploy-health-probe') then
    perform cron.unschedule('deploy-health-probe');
  end if;
  if exists (select 1 from cron.job where jobname = 'deploy-health-probe-settle') then
    perform cron.unschedule('deploy-health-probe-settle');
  end if;
  perform cron.schedule(
    'deploy-health-probe',
    '47 * * * *',
    $job$select public.fire_deploy_health_probe()$job$
  );
  perform cron.schedule(
    'deploy-health-probe-settle',
    '*/5 * * * *',
    $job$select public.settle_deploy_health_probes()$job$
  );
end
$cron$;

-- The dispatcher is superseded: it could only ever record a missing token, and this probe
-- does the check itself. Its two `no_token` rows were the whole of its history.
drop view if exists public.deploy_health_dispatch_health;
drop function if exists public.dispatch_deploy_health();
drop table if exists public.deploy_health_dispatches;
