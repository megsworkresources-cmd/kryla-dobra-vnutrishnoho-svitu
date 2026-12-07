-- Watches the watchers: both alert jobs must keep firing, a bad verdict must have an alert
-- row behind it, and a drill must never look like an incident.
--
-- Three checks agreed with each other and still left one hole. `deploy-health-probe` proves
-- production is being compared with main, `bun run check:deploy-probe` reports that verdict
-- (including whether a webhook is configured and whether its last message was rejected), and
-- `deploy-health-alert` does the posting. Nothing observed the posting *job*: when
-- `deploy-health-alert` or `client-error-alert` stopped firing, `deploy_health_alerts` simply
-- stopped growing, `last_alert_status` stayed at whatever it last said — usually `sent` — and
-- every check stayed green while a real outage reached nobody. A verdict with no row behind
-- it was the same silence, one step earlier.
--
-- `public.deploy_alert_pipeline_health` is that missing fact: pg_cron's own run history for
-- both jobs (started, finished, outcome, whether a run is hung), the verdict currently on
-- record with the last attempt of its kind, whether a client-error jump is currently
-- visible, and three counts of drill leftovers. Timestamps, statuses, a kind and counts —
-- never a message, a URL, a token or page content — so `bun run check:deploy-alerts` can
-- judge them with the publishable key, like every other check here.
--
-- The two rules, and why they are shaped this way:
--
--   * a job is stale when it has not started for 20 minutes (four missed slots of a
--     five-minute job), when it is paused or missing, when its last completed run failed,
--     or when a run has been `running` for ten minutes (both functions finish in seconds);
--   * a bad verdict is unalerted when no alert row of that kind exists inside the same six
--     hours the function itself waits before repeating one. The comparison deliberately
--     uses that repeat window instead of "a row after this probe": a probe settles every 15
--     minutes while an incident persists, so a row-after-probe rule would call a correctly
--     deduplicated, still-open incident unalerted. A verdict younger than ten minutes is
--     not judged at all — the job has two slots to speak before it is late.
--
-- `client_error_alert_kind()` can answer "is there a jump" but not "when did it start", so
-- the view reports a jump only once the current fifteen-minute window has been visible for
-- ten minutes. That is the same grace, read from the window rather than the probe.

/**
 * The same two functions, one line longer: a drill message now says it is a drill.
 *
 * `scripts/deploy-alert-drill.mjs` posts through these functions so it exercises the real
 * verdict, cooldown, channel detection, body shape and pg_net request. What it could not
 * change was the message: `[deploy-health] behind: drill: production serves aaaaaaa, main is
 * bbbbbbb` and `[client-errors] 12 reports in 15 min (baseline 0): chunk 12 on /__drill`
 * are, on a lock screen, indistinguishable from an outage. A message that can be mistaken
 * for a real incident is worse than no drill, so both now start with `[drill] `.
 *
 * The mark comes from the synthetic data the drill alone writes — a probe detail that
 * starts with `drill:`, and the reserved route `/__drill` — rather than from a parameter,
 * because the signature is part of the schema contract and the generated types (`Args:
 * never`) and a second overload would need both changed to say nothing new. `settle_deploy_health_probes`
 * writes fixed note formats and none starts with `drill:`, and `record_client_error` reduces
 * any route to an app page, so a real verdict cannot produce either marker.
 *
 * Nothing else changes: a drill still respects the cooldown, still posts to the same URL,
 * and a real alert is still `[deploy-health] …` or `[client-errors] …`.
 */
create or replace function public.alert_deploy_health()
returns text
language plpgsql
security definer
set search_path = public, net, vault
as $$
declare
  verdict text[];
  out_kind text;
  note text;
  message text;
  webhook text;
  target text;
  -- Not `request_id`: that would shadow the column of the same name in the delete below.
  req bigint;
  last_kind text;
  last_status text;
  last_at timestamptz;
  cooldown interval;
  deployed_status text;
  drill boolean;
  site text := 'https://kryla-dobra-vnutrishnoho-svitu.vercel.app';
begin
  update public.deploy_health_alerts a
  set http_status = r.status_code,
      status = case when r.status_code between 200 and 299 then 'sent' else 'failed' end
  from net._http_response r
  where a.request_id = r.id
    and a.status = 'queued';

  delete from net._http_response
  where id in (
    select request_id from public.deploy_health_alerts
    where request_id is not null and status <> 'queued'
  );

  verdict := public.deploy_health_alert_kind();
  out_kind := verdict[1];
  note := verdict[2];

  if out_kind = 'pending' then
    return 'pending';
  end if;

  -- Only the drill writes a probe detail that starts this way.
  drill := coalesce(note like 'drill:%', false);

  -- The last message that actually left the database decides whether this one is a repeat
  -- and whether an incident is open to be closed.
  select a.kind, a.status, a.attempted_at into last_kind, last_status, last_at
  from public.deploy_health_alerts a
  where a.status <> 'no_channel'
  order by a.attempted_at desc
  limit 1;

  if out_kind is null then
    -- Only a probe that is actually in sync closes an incident: a fresh merge that is
    -- still building, or a single unreadable GitHub answer, is neither a recovery nor a
    -- reason to buzz a phone.
    select p.status into deployed_status
    from public.deploy_health_probes p
    where p.settled_at is not null
    order by p.fired_at desc
    limit 1;

    if deployed_status is distinct from 'in_sync'
       or last_kind is null
       or last_kind = 'recovered'
       or last_at < now() - interval '7 days' then
      return 'quiet';
    end if;

    out_kind := 'recovered';
    message := case when drill then '[drill] ' else '' end
      || '[deploy-health] Production is back in sync with main. ' || site;
  else
    cooldown := case
      when last_status = 'failed' then interval '30 minutes'
      else interval '6 hours'
    end;

    if last_kind = out_kind and last_at > now() - cooldown then
      return 'recent';
    end if;

    message := case when drill then '[drill] ' else '' end
      || '[deploy-health] ' || out_kind || ': ' || note || '. ' || site;
  end if;

  select decrypted_secret into webhook
  from vault.decrypted_secrets
  where name = 'deploy_alert_webhook_url'
  limit 1;

  if webhook is null or length(trim(webhook)) = 0 then
    if not exists (
      select 1 from public.deploy_health_alerts
      where status = 'no_channel' and attempted_at > now() - interval '6 hours'
    ) then
      insert into public.deploy_health_alerts (kind, status, detail)
      values (out_kind, 'no_channel', 'vault secret deploy_alert_webhook_url is not set');
    end if;
    return 'no_channel';
  end if;

  webhook := trim(webhook);

  -- A JSON publish is parsed only at ntfy's root URL; the topic stays in the stored URL
  -- for deploy_alert_body to read. Slack, Discord and Google Chat use the URL as stored.
  target := case
    when position('ntfy' in webhook) > 0
      then regexp_replace(webhook, '^(https?://[^/]+).*$', '\1')
    else webhook
  end;

  req := net.http_post(
    url := target,
    body := public.deploy_alert_body(webhook, message),
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'User-Agent', 'tykhe-mistse-deploy-alert'
    ),
    timeout_milliseconds := 8000
  );

  insert into public.deploy_health_alerts (kind, status, detail, request_id)
  values (out_kind, 'queued', message, req);

  -- A handful of rows a month, but still ages out.
  delete from public.deploy_health_alerts where attempted_at < now() - interval '90 days';

  return out_kind;
end;
$$;

comment on function public.alert_deploy_health() is
  'Posts the latest probe verdict to the Vault webhook deploy_alert_webhook_url (alert, reminder, or recovery), and settles the previous delivery. A drill probe marks its message [drill]. Returns quiet, pending, recent, no_channel, or the alert kind. No token, no page content.';

revoke all on function public.alert_deploy_health() from public, anon, authenticated;

create or replace function public.alert_client_errors()
returns text
language plpgsql
security definer
set search_path = public, net, vault
as $$
declare
  note text;
  message text;
  url text;
  req bigint;
  last_status text;
  last_at timestamptz;
  drill boolean;
  site text := 'https://kryla-dobra-vnutrishnoho-svitu.vercel.app';
begin
  update public.client_error_alerts a
  set http_status = r.status_code,
      status = case when r.status_code between 200 and 299 then 'sent' else 'failed' end
  from net._http_response r
  where a.request_id = r.id
    and a.status = 'queued';

  delete from net._http_response
  where id in (
    select request_id from public.client_error_alerts
    where request_id is not null and status <> 'queued'
  );

  note := public.client_error_alert_kind();
  if note is null then
    return 'quiet';
  end if;

  -- The drill counts its synthetic reports against a route the app cannot claim, and
  -- `client_error_alert_kind()` names it in the note.
  drill := position('__drill' in note) > 0;

  select a.status, a.attempted_at into last_status, last_at
  from public.client_error_alerts a
  where a.status <> 'no_channel'
  order by a.attempted_at desc
  limit 1;

  -- A failed webhook is retried sooner; a delivered one is not repeated for six hours.
  if last_status = 'failed' and last_at > now() - interval '30 minutes' then
    return 'recent';
  end if;
  if last_status in ('queued', 'sent') and last_at > now() - interval '6 hours' then
    return 'recent';
  end if;

  select decrypted_secret into url
  from vault.decrypted_secrets
  where name = 'deploy_alert_webhook_url'
  limit 1;

  if url is null or length(trim(url)) = 0 then
    if not exists (
      select 1 from public.client_error_alerts
      where status = 'no_channel' and attempted_at > now() - interval '6 hours'
    ) then
      insert into public.client_error_alerts (status, detail)
      values ('no_channel', 'vault secret deploy_alert_webhook_url is not set');
    end if;
    return 'no_channel';
  end if;

  url := trim(url);
  message := case when drill then '[drill] ' else '' end
    || '[client-errors] ' || note || '. ' || site;

  req := net.http_post(
    url := url,
    body := public.deploy_alert_body(url, message),
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'User-Agent', 'tykhe-mistse-client-errors'
    ),
    timeout_milliseconds := 8000
  );

  insert into public.client_error_alerts (status, detail, request_id)
  values ('queued', message, req);

  delete from public.client_error_alerts where attempted_at < now() - interval '90 days';

  return 'sent';
end;
$$;

comment on function public.alert_client_errors() is
  'Posts a client-error rate jump to the Vault webhook deploy_alert_webhook_url, at most once per six hours, and settles the previous delivery. A drill counter on /__drill marks its message [drill]. Returns quiet, recent, no_channel, or sent. No token, no page content.';

revoke all on function public.alert_client_errors() from public, anon, authenticated;

/**
 * The verdict on record, as the reader of the view is allowed to see it.
 *
 * A view runs with its owner's privileges, but PostgreSQL checks a called function's EXECUTE
 * privilege against the *reader* — and `deploy_health_alert_kind()` and
 * `client_error_alert_kind()` are revoked from every API role, because they are the cron
 * jobs' own decision functions. Rather than grant those to `anon`, this one definer function
 * answers exactly the three facts the view publishes — the kind, when it was recorded, and
 * whether a client-error jump is visible — and nothing else: no note text, no route list, no
 * commit.
 */
create or replace function public.alert_pipeline_state()
returns jsonb
language sql
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'kind', nullif((public.deploy_health_alert_kind())[1], 'pending'),
    'since', (
      select p.settled_at from public.deploy_health_probes p
      where p.settled_at is not null
      order by p.fired_at desc
      limit 1
    ),
    -- A jump is only reported once its window has been visible for ten minutes, so the job
    -- has had two slots to speak before the check calls it unalerted.
    'jump', (
      public.client_error_alert_kind() is not null
      and (
        select min(e.bucket) from public.client_error_events e
        where e.bucket >= date_trunc('minute', now()) - interval '15 minutes'
      ) < now() - interval '10 minutes'
    )
  );
$$;

comment on function public.alert_pipeline_state() is
  'The verdict the next deploy alert would carry (kind and time) and whether a client-error jump is visible, for the read-only pipeline view. No note text, no routes, no token.';

revoke all on function public.alert_pipeline_state() from public;
grant execute on function public.alert_pipeline_state() to anon, authenticated;

/**
 * Are the jobs that deliver a verdict still delivering, and has the verdict on record ever
 * reached one?
 *
 * `cron.job_run_details` is the only honest source for "the job fired": an alert table that
 * stops growing is exactly what a dead job looks like, and a `sent` row from last month would
 * otherwise keep a check green forever. The run history is bounded to two days because every
 * fact here concerns the newest runs of a five-minute job.
 *
 * The verdict half reads the same two functions the jobs do, through
 * `alert_pipeline_state()`, so the view cannot disagree with what would actually be sent.
 * Neither function's text leaves the database: only the kind, the timestamps and, for client
 * errors, a boolean.
 */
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
    where a.detail like '[drill]%') as drill_client_alerts
from verdict v;

comment on view public.deploy_alert_pipeline_health is
  'Whether deploy-health-alert and client-error-alert are firing, whether the verdict on record has an alert row of its kind inside its six-hour repeat window, whether a client-error jump is visible, and how many rows an interrupted drill left behind. No message, no URL, no token, no page content.';

grant select on public.deploy_alert_pipeline_health to anon, authenticated;

-- No cron change is needed: both jobs keep calling the same no-argument functions.
