#!/usr/bin/env node
/**
 * Notices a scheduled purge that stopped working, without a database password.
 *
 * pg_cron runs the delete inside the database, which is why it needs no secret — and a
 * failure used to have nowhere to appear. The job records every run in
 * `public.report_retention_runs`, and the view `public.report_retention_health` exposes
 * only the last run's status, time and window. This check reads that view through
 * PostgREST with the publishable key the app already ships, so it runs in CI and by hand
 * with nothing to configure and no secret to find.
 *
 *   node scripts/retention-health.mjs
 *
 * It fails when the last run failed, when no run has ever been recorded (a job that was
 * never scheduled), when the last run is older than 36 hours, and when the recorded window
 * is no longer the 90 days `/privacy` promises — a job that quietly purges after 120 days
 * would otherwise look healthy.
 */
import {
  HEALTH_MAX_AGE_HOURS,
  RETENTION_DAYS,
  evaluateRetentionHealth,
} from "./report-retention-core.mjs";
import { readPublicView } from "./public-view.mjs";

let rows;
try {
  rows = await readPublicView("report_retention_health");
} catch (error) {
  console.error(`Retention health could not be read: ${error.message}`);
  console.error(
    "Apply supabase/migrations/20261201130000_report_retention_runs.sql and check the grant on public.report_retention_health.",
  );
  process.exit(1);
}

const latest = rows[0];
const verdict = evaluateRetentionHealth({
  status: latest?.["last_status"],
  ranAt: latest?.["last_ran_at"],
  retainDays: latest?.["retain_days"],
  expectedDays: RETENTION_DAYS,
  maxAgeHours: HEALTH_MAX_AGE_HOURS,
});

if (verdict.ok) {
  console.log(verdict.line);
  process.exit(0);
}

for (const problem of verdict.problems) console.error(`✗ ${problem}`);
console.error(
  "The purge is scheduled in the database by pg_cron, so a failure means reviewed reports are not being deleted.",
);
console.error(
  "Read what happened: select status, ran_at, deleted, unreviewed, error from public.report_retention_runs order by ran_at desc limit 10;",
);
console.error(
  "And whether the job runs at all: select jobname, status, return_message, start_time from cron.job_run_details order by runid desc limit 5;",
);
process.exit(1);
