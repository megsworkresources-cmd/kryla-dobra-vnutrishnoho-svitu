-- A drill also writes a counter, and the leftover check could not see it.
--
-- `20261204110000` counted a drill's probe, its deploy alert and its client-error alert.
-- The drill's intake step posts a real report on the reserved `/__drill` route, which lands
-- in `client_error_events`, and `client-error-alert` reads that table to decide a jump: a
-- counter an interrupted drill left behind is exactly the row that can push the real rate over
-- the threshold while the check is green and no drill is running. The cleanup deletes every
-- row on `/__drill`, but only when the drill gets to run.
--
-- `/__drill` is the route no page of this app can be — `clientErrorRoute()` re-validates
-- every stored route, and the drill is the only writer of this one — so matching it exactly
-- cannot count a real child's report as a drill's.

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
    where e.route = '/__drill') as drill_events
from verdict v;

comment on view public.deploy_alert_pipeline_health is
  'Whether deploy-health-alert and client-error-alert are firing, whether the verdict on record has an alert row of its kind inside its six-hour repeat window, whether a client-error jump is visible, and how many probe, alert and client-error counter rows an interrupted drill left behind. No message, no URL, no token, no page content.';

grant select on public.deploy_alert_pipeline_health to anon, authenticated;
