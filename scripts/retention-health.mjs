#!/usr/bin/env node
/**
 * Notices a scheduled purge that stopped working, without a database password.
 *
 * pg_cron runs the delete inside the database, which is why it needs no secret — and a
 * failure used to have nowhere to appear. The job now records every run in
 * `public.report_retention_runs`, and the view `public.report_retention_health` exposes
 * only the last run's status, time and window. This check reads that view through
 * PostgREST with the publishable key the app already ships, so it runs in CI and by hand
 * with nothing to configure and no secret to find.
 *
 *   node scripts/retention-health.mjs
 *
 * It fails when the last run failed, when no run has ever been recorded (a job that was
 * never scheduled), or when the last run is older than 36 hours — the job runs daily at
 * 04:13 UTC, so a run that old did not happen.
 */
import { HEALTH_MAX_AGE_HOURS, evaluateRetentionHealth } from "./report-retention-core.mjs";

// The publishable key is public by design and committed in .env.production.
for (const file of [".env.production", ".env.local"]) {
  try {
    process.loadEnvFile?.(file);
  } catch {
    // A missing file is fine; the check reports that it cannot look.
  }
}

const url = (process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL ?? "").replace(/\/+$/, "");
const key =
  process.env.SUPABASE_PUBLISHABLE_KEY ??
  process.env.VITE_SUPABASE_PUBLISHABLE_KEY ??
  process.env.SUPABASE_ANON_KEY ??
  "";

if (!url || !key) {
  console.error(
    "Retention health cannot be checked: no Supabase URL or publishable key. Set SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY.",
  );
  process.exit(1);
}

let rows;
try {
  const response = await fetch(`${url}/rest/v1/report_retention_health?select=*`, {
    headers: { apikey: key, Authorization: `Bearer ${key}` },
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) {
    const body = await response.text().catch(() => "");
    console.error(
      `Retention health could not be read: HTTP ${response.status} ${body.slice(0, 200)}`,
    );
    console.error(
      "Apply supabase/migrations/20261201130000_report_retention_runs.sql and check the grant on public.report_retention_health.",
    );
    process.exit(1);
  }
  rows = await response.json();
} catch (error) {
  console.error(`Retention health could not be read: ${error.message}`);
  process.exit(1);
}

const latest = Array.isArray(rows) ? rows[0] : undefined;
const verdict = evaluateRetentionHealth({
  status: latest?.last_status,
  ranAt: latest?.last_ran_at,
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
