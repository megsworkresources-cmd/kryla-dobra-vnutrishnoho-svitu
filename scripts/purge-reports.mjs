#!/usr/bin/env node
/**
 * Deletes AI reports whose review finished more than 90 days ago, so the promise on
 * `/privacy` is kept by a job instead of by memory (C3.6.7).
 *
 *   SUPABASE_DB_PASSWORD='…' bun run purge:reports
 *   SUPABASE_DB_URL='postgresql://…' bun run purge:reports
 *   node scripts/purge-reports.mjs --require --retain-days 90
 *
 * It calls `public.purge_reviewed_ai_reports(90)`, which deletes only rows that have
 * a `reviewed_at` older than the window, and then counts the rows still waiting for
 * review: those are never deleted, so one older than the window fails the run and a
 * person handles it. A missing database URL is a warning, not a failure: the daily
 * purge itself runs inside the database on pg_cron
 * (`supabase/migrations/20261201103000_report_retention_schedule.sql`), so the only
 * thing left unrun is this backlog count — and a job that is red every morning
 * teaches people to ignore the alarm that matters.
 *
 * The connection is assembled from the password exactly as `scripts/schema-drift.mjs`
 * does it: only the password is stored, and CI reaches the database through the
 * pooler because the direct host is IPv6-only.
 */
import { parseArgs } from "node:util";
import postgres from "postgres";
import { RETENTION_DAYS, retainDays, retentionSummary } from "./report-retention-core.mjs";

// Local values live in .env.local (untracked); .env is kept for older checkouts.
for (const file of [".env.local", ".env"]) {
  try {
    process.loadEnvFile?.(file);
  } catch {
    // A missing file is fine; the run reports that it is not configured.
  }
}

const { values } = parseArgs({
  options: {
    url: { type: "string" },
    "retain-days": { type: "string" },
    help: { type: "boolean", short: "h", default: false },
  },
});

if (values.help) {
  console.log(
    [
      "Usage: node scripts/purge-reports.mjs [--retain-days <days>] [--url <connection string>]",
      "",
      "  --retain-days days after review before a report is deleted (default 90)",
      "  --url         connection string; otherwise read from the environment",
      "",
      "Deletes only reviewed rows. Unreviewed rows are counted and never deleted.",
    ].join("\n"),
  );
  process.exit(0);
}

function poolerUrlFromPassword() {
  const password = process.env.SUPABASE_DB_PASSWORD;
  if (!password) return undefined;
  const ref = process.env.SUPABASE_PROJECT_REF || "pahlmmtskmlrhcuevdyc";
  const user = process.env.SUPABASE_DB_USER || `postgres.${ref}`;
  const host = process.env.SUPABASE_POOLER_HOST || "aws-1-us-east-1.pooler.supabase.com";
  const port = process.env.SUPABASE_POOLER_PORT || "6543";
  const encoded = encodeURIComponent(password).replace(
    /[!'()*]/g,
    (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `postgresql://${user}:${encoded}@${host}:${port}/postgres`;
}

const databaseUrl =
  values.url ??
  process.env.SUPABASE_DB_URL ??
  poolerUrlFromPassword() ??
  process.env.LOVABLE_DB_MIGRATION_URL ??
  process.env.POSTGRES_URL ??
  process.env.DATABASE_URL;

if (!databaseUrl) {
  const lines = [
    "Report retention backlog not checked: no database password reached this run.",
    "The 90-day purge itself still runs — it is scheduled in the database with pg_cron.",
    "Read the backlog without a secret: select jobname, status, return_message, start_time" +
      " from cron.job_run_details order by runid desc limit 5;",
    "To have this workflow check it too, add a repository secret (Settings → Secrets and" +
      " variables → Actions → the Secrets tab, not Variables) named exactly" +
      " SUPABASE_DB_PASSWORD, or SUPABASE_DB_URL. A secret stored in an environment only" +
      " reaches jobs that declare that environment.",
  ];
  // A warning, not a failure: the purge no longer depends on this run, so a red job
  // every morning would only teach people to ignore the alarm that matters. A report
  // that has waited too long is still a failure, below.
  for (const line of lines) console.warn(line);
  if (process.env.GITHUB_ACTIONS === "true") {
    for (const line of lines.slice(0, 2)) {
      console.log(`::warning title=Report retention backlog not checked::${line}`);
    }
  }
  process.exit(0);
}

const retain = retainDays(values["retain-days"] ?? process.env.REPORT_RETENTION_DAYS);
const sql = postgres(databaseUrl, { max: 1, prepare: false, connect_timeout: 10, ssl: "require" });

try {
  const [purged] = await sql`
    select public.purge_reviewed_ai_reports((${retain})::integer)::integer as deleted
  `;
  const [row] = await sql`
    select
      count(*) filter (where reviewed_at is null)::int as unreviewed,
      coalesce(
        floor(
          extract(epoch from now() - min(created_at) filter (where reviewed_at is null)) / 86400
        )::int,
        0
      ) as oldest_days
    from public.ai_reports
  `;
  await sql.end();

  const summary = retentionSummary({
    deleted: Number(purged?.deleted ?? 0),
    unreviewed: Number(row?.unreviewed ?? 0),
    oldestUnreviewedDays: Number(row?.oldest_days ?? 0),
    retainDays: retain,
  });

  for (const line of summary.lines) console.log(line);
  if (!summary.ok) {
    for (const problem of summary.problems) console.error(`✗ ${problem}`);
    console.error(
      "A report is only purged after it is marked reviewed; the backlog is an operator task (C3.4).",
    );
    process.exit(1);
  }
  console.log(`Report retention (${RETENTION_DAYS}-day default) looks correct.`);
} catch (error) {
  await sql.end().catch(() => {});
  // A purge that cannot run must not look like a purge that found nothing.
  console.error(`Report retention could not run: ${error.message}`);
  console.error(
    "Apply supabase/migrations/20261201100000_ai_report_retention.sql, then check the secret and connection.",
  );
  process.exit(1);
}
