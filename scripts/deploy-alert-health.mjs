#!/usr/bin/env node
/**
 * Goes red when the jobs that deliver an alert stop delivering: when `deploy-health-alert` or
 * `client-error-alert` stops firing, when a bad production verdict has no alert row behind it,
 * when a client-error jump has not been sent, or when an interrupted drill left rows in the
 * real history — its probe or its alerts. Its client-error counter cannot page anyone
 * (`client_error_alert_kind()` leaves `/__drill` out unless the drill's own transaction set
 * `tykhe.drill`), but it is still counted, because a sweep it did not finish is still a
 * sweep that did not finish.
 *
 *   node scripts/deploy-alert-health.mjs
 *
 * The fact it reads did not exist before: `public.deploy_alert_pipeline_health`
 * (`20261204110000`) exposes pg_cron's own run history for both jobs next to the verdict on
 * record, so "the job is alive and the verdict has reached it" is one read with the
 * publishable key. A dead job is invisible to `check:deploy-probe`, which only sees the
 * verdict and the last `sent`/`failed` row: a table that stops growing looks like a table
 * with a good last row.
 *
 * Exit codes: 0 when both jobs fired recently and the verdict on record has an alert inside
 * its repeat window; 1 when a job is missing, paused, silent, failed or hung, or when the
 * verdict or a client-error jump has no attempt behind it.
 */
import { evaluateAlertPipelineHealth } from "./deploy-alert-health-core.mjs";
import { readPublicView } from "./public-view.mjs";

let rows;
try {
  rows = await readPublicView("deploy_alert_pipeline_health");
} catch (error) {
  console.error(`Alert pipeline health could not be read: ${error.message}`);
  console.error(
    "Apply supabase/migrations/20261204110000_alert_pipeline_watch.sql and check the grant on public.deploy_alert_pipeline_health.",
  );
  process.exit(1);
}

const verdict = evaluateAlertPipelineHealth(rows[0]);

if (verdict.ok) {
  console.log(verdict.line);
  process.exit(0);
}

for (const problem of verdict.problems) console.error(`✗ ${problem}`);

console.error(
  [
    "",
    "Both alert jobs are pg_cron entries; check them with:",
    "  select jobname, schedule, active from cron.job where jobname like '%alert%';",
    "And their runs, with the error each returned:",
    "  select j.jobname, r.status, r.return_message, r.start_time",
    "  from cron.job_run_details r join cron.job j using (jobid)",
    "  order by r.start_time desc limit 10;",
    "Then what was actually attempted:",
    "  select attempted_at, kind, status, http_status, detail from public.deploy_health_alerts order by attempted_at desc limit 5;",
    "  select attempted_at, status, http_status, detail from public.client_error_alerts order by attempted_at desc limit 5;",
    "A drill's leftover counter is on route /__drill (the real rate ignores it):",
    "  select bucket, kind, reports from public.client_error_events where route = '/__drill';",
    "If a drill was interrupted, `bun run drill:deploy-alert` sweeps its rows before anything else.",
  ].join("\n"),
);
process.exit(1);
