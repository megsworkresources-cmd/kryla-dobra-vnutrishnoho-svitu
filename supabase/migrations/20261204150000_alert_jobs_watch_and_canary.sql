-- Two gaps: a stopped alert job reported nothing until the next push, and nothing proved
-- the webhook itself still accepted a message while the site was healthy.
--
-- The dead-job check was `check:deploy-alerts`, which only runs in the GitHub workflow:
-- the repository's own rule is that a check which has to be punctual lives in pg_cron,
-- because GitHub's `schedule` runs 12–15 h late. `deploy-health-alert` can report a dead
-- probe (it is the one that posts), and `client-error-alert` can report its own rate, but
-- neither has anything that notices the *other* one has stopped, and the webhook being
-- revoked is only discovered when a real incident tries to use it.
--
-- So the probe job now calls a watcher every quarter-hour: `deploy-health-probe` already
-- reports its own death as `stale_probe`, so the watcher adds no new silent component.
-- The canary posts one message a week through the same function that would carry an
-- incident, so a revoked URL or a rotated secret is found while the site is healthy.
--
-- Their rows go in `deploy_alert_canaries`, not `deploy_health_alerts`: the deploy alert
-- function treats the newest row in that table as the incident on record and would post a
-- "Production is back in sync with main" after the canary, with no incident to recover.

create table if not exists public.deploy_alert_canaries (
  id bigint generated always as identity primary key,
  attempted_at timestamptz not null default now(),
  kind text not null check (kind in ('canary', 'alert_jobs', 'watch')),
  status text not null check (status in ('queued', 'sent', 'failed', 'no_channel', 'quiet')),
  http_status integer,
  detail text,
  request_id bigint
);

comment on table public.deploy_alert_canaries is
  'A weekly canary that proves the alert webhook still accepts a message, the watcher''s report that an alert job stopped, and one heartbeat row per watcher run. No message body of an incident, no URL, no token.';

alter table public.deploy_alert_canaries enable row level security;

/**
 * Why a job in `cron.job` should be reported, or null when it is fine.
 *
 * The same four facts the JavaScript check applies: missing, paused, no start for
 * `p_silence` (four missed slots of a five-minute job), or a last run that failed or has
 * been `running` for ten minutes — both alert functions finish in seconds.
 *
 * A null `p_silence` checks only that the job is there and active, which is all the
 * weekly canary needs: its first run is a week away and `has never run` would alert before
 * it had a chance to.
 */
create or replace function public.alert_job_stalled(p_jobname text, p_silence interval = null)
returns text
language plpgsql
security definer
set search_path = public
as $body$
declare
  j record;
  last_status text;
  last_started timestamptz;
  running_since timestamptz;
begin
  select jobid, active into j from cron.job where jobname = p_jobname;

  if j.jobid is null then
    return p_jobname || ' is missing from cron.job';
  end if;
  if not j.active then
    return p_jobname || ' is paused';
  end if;
  if p_silence is null then
    return null;
  end if;

  select r.status, r.start_time into last_status, last_started
  from cron.job_run_details r
  where r.jobid = j.jobid
  order by r.start_time desc
  limit 1;

  if last_started is null then
    return p_jobname || ' has never run';
  end if;
  if last_started < now() - p_silence then
    return p_jobname || ' has not started for '
      || round(extract(epoch from now() - last_started) / 60) || ' min';
  end if;
  if last_status = 'failed' then
    return p_jobname || ' last run failed';
  end if;

  select min(r.start_time) into running_since
  from cron.job_run_details r
  where r.jobid = j.jobid and r.status = 'running';

  if running_since is not null and running_since < now() - interval '10 minutes' then
    return p_jobname || ' has been running since '
      || to_char(running_since, 'HH24:MI');
  end if;

  return null;
end;
$body$;

comment on function public.alert_job_stalled(text, interval) is
  'Why a pg_cron job should be reported (missing, paused, silent for the given interval, last run failed or stuck), or null. A null interval checks only that the job exists and is active.';

/**
 * Reports an alert job that stopped, every quarter-hour, from the probe job.
 *
 * The probe job is the one component already watched: if it stops, `deploy-health-alert`
 * posts `stale_probe` about it. So this runs from there and adds no new job that could
 * stop silently. It also reports the weekly canary being paused or missing, and a canary
 * that the webhook rejected or never reached, because that is the webhook failing while
 * the site is healthy.
 *
 * A heartbeat row per run is what `check:deploy-alerts` reads as "the watcher itself is
 * alive" — the one thing this function cannot report about itself.
 */
create or replace function public.alert_alert_jobs()
returns text
language plpgsql
security definer
set search_path = public, net, vault
as $body$
declare
  site text := 'https://kryla-dobra-vnutrishnoho-svitu.vercel.app';
  problems text[] := '{}';
  jobname text;
  stalled text;
  url text;
  target text;
  message text;
  req bigint;
  canary_status text;
  canary_http integer;
  canary_at timestamptz;
begin
  -- Settle the previous delivery and forget its pg_net row, like every alert function.
  update public.deploy_alert_canaries c
  set http_status = r.status_code,
      status = case when r.status_code between 200 and 299 then 'sent' else 'failed' end
  from net._http_response r
  where c.request_id = r.id and c.status = 'queued';
  delete from net._http_response
  where id in (
    select request_id from public.deploy_alert_canaries
    where request_id is not null and status <> 'queued'
  );

  -- The heartbeat goes first: a run that finds something to report is still a run.
  insert into public.deploy_alert_canaries (kind, status) values ('watch', 'quiet');

  -- Four heartbeat rows an hour still age out, including on the quiet path below.
  delete from public.deploy_alert_canaries where attempted_at < now() - interval '30 days';

  foreach jobname in array array['deploy-health-alert', 'client-error-alert'] loop
    stalled := public.alert_job_stalled(jobname, interval '20 minutes');
    if stalled is not null then
      problems := problems || stalled;
    end if;
  end loop;

  stalled := public.alert_job_stalled('deploy-alert-canary');
  if stalled is not null then
    problems := problems || stalled;
  end if;

  select c.status, c.http_status, c.attempted_at
  into canary_status, canary_http, canary_at
  from public.deploy_alert_canaries c
  where c.kind = 'canary'
  order by c.attempted_at desc
  limit 1;

  if canary_at is not null then
    if canary_at < now() - interval '8 days' then
      problems := problems
        || format(
          'the weekly canary last posted %s days ago',
          round(extract(epoch from now() - canary_at) / 86400)
        );
    elsif canary_at > now() - interval '2 days' then
      -- Only a fresh failure is reported: the next canary is a week away, and a stale
      -- failed row would otherwise repeat every six hours until it ran again.
      if canary_status = 'failed' then
        problems := problems
          || format(
            'the weekly canary was rejected (HTTP %s)',
            coalesce(canary_http::text, 'nothing')
          );
      elsif canary_status = 'no_channel' then
        problems := problems || 'the weekly canary found no webhook to post to';
      end if;
    end if;
  end if;

  if coalesce(array_length(problems, 1), 0) = 0 then
    return 'quiet';
  end if;

  if exists (
    select 1 from public.deploy_alert_canaries
    where kind = 'alert_jobs' and attempted_at > now() - interval '6 hours'
  ) then
    return 'recent';
  end if;

  select decrypted_secret into url
  from vault.decrypted_secrets
  where name = 'deploy_alert_webhook_url'
  limit 1;

  if url is null or length(trim(url)) = 0 then
    insert into public.deploy_alert_canaries (kind, status, detail)
    values ('alert_jobs', 'no_channel', array_to_string(problems, '; '));
    return 'no_channel';
  end if;

  url := trim(url);

  -- A JSON publish is parsed only at ntfy's root URL; the topic stays in the stored URL
  -- for deploy_alert_body to read. Slack, Discord and Google Chat use it as stored.
  target := case
    when position('ntfy' in url) > 0
      then regexp_replace(url, '^(https?://[^/]+).*$', '\1')
    else url
  end;

  message := '[alert-jobs] ' || array_to_string(problems, '; ') || '. ' || site;

  req := net.http_post(
    url := target,
    body := public.deploy_alert_body(url, message),
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'User-Agent', 'tykhe-mistse-alert-jobs'
    ),
    timeout_milliseconds := 8000
  );

  insert into public.deploy_alert_canaries (kind, status, detail, request_id)
  values ('alert_jobs', 'queued', message, req);

  return 'sent';
end;
$body$;

comment on function public.alert_alert_jobs() is
  'Reports an alert job that stopped, the canary being paused or missing, and a canary the webhook rejected, to the Vault webhook as [alert-jobs]. Writes one heartbeat row per run. Returns quiet, recent, no_channel or sent. No token, no incident content.';

/**
 * One message a week through the same delivery an incident would use.
 *
 * A revoked Slack webhook, a rotated token or a deleted channel is otherwise discovered
 * only when a real incident tries to use it. The message says it is a canary, so it can
 * never be read as an incident, and it proves the whole chain: Vault secret, body
 * encoding, pg_net and the endpoint's answer. Its answer is recorded so the watcher can
 * report a rejected canary while the site is healthy.
 */
create or replace function public.alert_webhook_canary()
returns text
language plpgsql
security definer
set search_path = public, net, vault
as $body$
declare
  site text := 'https://kryla-dobra-vnutrishnoho-svitu.vercel.app';
  url text;
  target text;
  message text;
  req bigint;
begin
  update public.deploy_alert_canaries c
  set http_status = r.status_code,
      status = case when r.status_code between 200 and 299 then 'sent' else 'failed' end
  from net._http_response r
  where c.request_id = r.id and c.status = 'queued';
  delete from net._http_response
  where id in (
    select request_id from public.deploy_alert_canaries
    where request_id is not null and status <> 'queued'
  );

  select decrypted_secret into url
  from vault.decrypted_secrets
  where name = 'deploy_alert_webhook_url'
  limit 1;

  if url is null or length(trim(url)) = 0 then
    insert into public.deploy_alert_canaries (kind, status, detail)
    values ('canary', 'no_channel', 'vault secret deploy_alert_webhook_url is not set');
    return 'no_channel';
  end if;

  url := trim(url);
  target := case
    when position('ntfy' in url) > 0
      then regexp_replace(url, '^(https?://[^/]+).*$', '\1')
    else url
  end;

  message := '[canary] The alert webhook still accepts a message (weekly check). '
    || 'No incident: this one is sent while the site is healthy. ' || site;

  req := net.http_post(
    url := target,
    body := public.deploy_alert_body(url, message),
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'User-Agent', 'tykhe-mistse-alert-canary'
    ),
    timeout_milliseconds := 8000
  );

  insert into public.deploy_alert_canaries (kind, status, detail, request_id)
  values ('canary', 'queued', message, req);

  return 'sent';
end;
$body$;

comment on function public.alert_webhook_canary() is
  'Posts one weekly [canary] message through the same pg_net delivery an incident uses, so a revoked webhook or a rotated secret is found while the site is healthy. Returns no_channel or sent. No token, no incident content.';

revoke all on function public.alert_job_stalled(text, interval) from public;
revoke all on function public.alert_alert_jobs() from public;
revoke all on function public.alert_webhook_canary() from public;
revoke all on table public.deploy_alert_canaries from public;

-- The probe job already reports its own death, so the watcher rides along with it rather
-- than becoming a third job that could stop without anyone saying so.
create or replace function public.fire_deploy_health_probe()
returns bigint
language plpgsql
security definer
set search_path = public, net
as $body$
declare
  probe_id bigint;
  paths text[] := array['/', '/world', '/story', '/games', '/clouds', '/resources'];
  markers text[] := array[
    '<title>Тихе Місце',
    '<title>Мапа світу',
    '<title>Казка для мене',
    '<title>Ігри',
    '<title>Королівство хмар',
    '<title>Ресурси для батьків'
  ];
  route_ids bigint[] := '{}';
  i integer;
begin
  insert into public.deploy_health_probes (status) values ('pending')
  returning id into probe_id;

  update public.deploy_health_probes
  set production_request_id = net.http_get(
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
    url := 'https://api.github.com/repos/megsworkresources-cmd/kryla-dobra-vnutrishnoho-svitu/commits/main',
    headers := jsonb_build_object(
      'Accept', 'application/vnd.github+json',
      'X-GitHub-Api-Version', '2022-11-28',
      'User-Agent', 'tykhe-mistse-deploy-health'
    ),
    timeout_milliseconds := 10000
  )
  where id = probe_id;

  for i in 1 .. array_length(paths, 1) loop
    route_ids := route_ids || net.http_get(
      url := 'https://kryla-dobra-vnutrishnoho-svitu.vercel.app' || paths[i],
      headers := jsonb_build_object(
        'Cache-Control', 'no-cache',
        'Accept-Encoding', 'identity',
        'User-Agent', 'tykhe-mistse-deploy-health'
      ),
      timeout_milliseconds := 10000
    );
  end loop;

  update public.deploy_health_probes
  set route_paths = paths,
      route_markers = markers,
      route_request_ids = route_ids
  where id = probe_id;

  -- The job that would notice an alert job stopping only ran on a push; this runs it here,
  -- every quarter-hour, under the job whose own death is already reported as stale_probe.
  perform public.alert_alert_jobs();

  return probe_id;
end;
$body$;

comment on function public.fire_deploy_health_probe() is
  'Quarter-hourly pg_net probe of production /version.json, GitHub commits/main and six pages, which also runs the alert-job watcher. Returns the probe row id; no token, no page content stored.';

create or replace view public.deploy_alert_pipeline_health as
with jobs as (
  select
    (select jobid from cron.job where jobname = 'deploy-health-alert') as deploy_jobid,
    (select active from cron.job where jobname = 'deploy-health-alert') as deploy_active,
    (select jobid from cron.job where jobname = 'client-error-alert') as client_jobid,
    (select active from cron.job where jobname = 'client-error-alert') as client_active
), runs as (
  select r.jobid, r.status, r.start_time
  from cron.job_run_details r
  where r.start_time > now() - interval '2 days'
), deploy_runs as (
  select status, start_time from runs where jobid = (select deploy_jobid from jobs)
), client_runs as (
  select status, start_time from runs where jobid = (select client_jobid from jobs)
), verdict as (
  select
    s ->> 'kind' as kind,
    (s ->> 'since')::timestamptz as since,
    coalesce((s ->> 'jump')::boolean, false) as jump
  from public.alert_pipeline_state() s
)
select
  (select deploy_jobid is not null from jobs) as deploy_alert_job_exists,
  coalesce((select deploy_active from jobs), false) as deploy_alert_job_active,
  (select max(start_time) from deploy_runs) as deploy_alert_last_started_at,
  (select status from deploy_runs
    where status in ('succeeded', 'failed')
    order by start_time desc limit 1) as deploy_alert_last_status,
  (select start_time from deploy_runs
    where status in ('succeeded', 'failed')
    order by start_time desc limit 1) as deploy_alert_last_finished_at,
  (select min(start_time) from deploy_runs where status = 'running')
    as deploy_alert_running_since,
  (select client_jobid is not null from jobs) as client_error_alert_job_exists,
  coalesce((select client_active from jobs), false) as client_error_alert_job_active,
  (select max(start_time) from client_runs) as client_error_alert_last_started_at,
  (select status from client_runs
    where status in ('succeeded', 'failed')
    order by start_time desc limit 1) as client_error_alert_last_status,
  (select start_time from client_runs
    where status in ('succeeded', 'failed')
    order by start_time desc limit 1) as client_error_alert_last_finished_at,
  (select min(start_time) from client_runs where status = 'running')
    as client_error_alert_running_since,
  v.kind as deploy_verdict_kind,
  v.since as deploy_verdict_since,
  (select max(a.attempted_at) from public.deploy_health_alerts a
    where a.kind = v.kind) as deploy_verdict_alert_at,
  v.jump as client_error_jump,
  (select max(a.attempted_at) from public.client_error_alerts a) as client_error_alert_at,
  (select count(*)::int from public.deploy_health_probes p
    where p.detail like 'drill:%') as drill_probes,
  (select count(*)::int from public.deploy_health_alerts a
    where a.detail like '[drill]%') as drill_alerts,
  (select count(*)::int from public.client_error_alerts a
    where a.detail like '[drill]%') as drill_client_alerts,
  (select count(*)::int from public.client_error_events e
    where e.route = '/__drill') as drill_events,
  -- The watcher rides in the probe job, which can run while GitHub is silent; the newest
  -- heartbeat is what says the watcher itself is still running.
  (select max(c.attempted_at) from public.deploy_alert_canaries c
    where c.kind = 'watch') as watch_last_attempted_at
from verdict v;

comment on view public.deploy_alert_pipeline_health is
  'Whether deploy-health-alert and client-error-alert are firing, whether the verdict on record has an alert row of its kind inside its six-hour repeat window, whether a client-error jump is visible, how many rows an interrupted drill left behind, and when the alert-job watcher last ran. No message, no URL, no token, no page content.';

grant select on public.deploy_alert_pipeline_health to anon, authenticated;

-- Mondays, once a week, before the workday. pg_cron updates a job of the same name.
select cron.schedule(
  'deploy-alert-canary',
  '17 8 * * 1',
  'select public.alert_webhook_canary();'
);
