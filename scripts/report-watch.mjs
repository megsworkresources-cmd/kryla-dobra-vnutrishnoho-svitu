#!/usr/bin/env node
/**
 * Notices a safety report that nobody has looked at yet, without a database password.
 *
 * The app writes a report and, until now, nothing said so: triage began with a person
 * opening the table, and the 90-day retention clock only starts when a report is marked
 * reviewed — so an unseen report would be kept indefinitely while `/privacy` implies it
 * would not. `public.report_queue_health` is a one-row, aggregate view (count and age of
 * the oldest waiting report, no content and no author), readable with the same publishable
 * key the app ships. `.github/workflows/report-watch.yml` runs this hourly and keeps one
 * GitHub issue open while the count is above zero.
 *
 *   node scripts/report-watch.mjs
 *
 * Exit codes: 0 when the queue was read (whether or not reports are waiting — the issue
 * is the notice, so a report waiting for an hour does not turn the job red), 1 when the
 * queue cannot be read at all. The count is written to `unreviewed` in `$GITHUB_OUTPUT`
 * for the workflow.
 */
import { evaluateReportQueue } from "./report-queue-core.mjs";
import { readPublicView, writeGithubOutputs } from "./public-view.mjs";

let rows;
try {
  rows = await readPublicView("report_queue_health");
} catch (error) {
  console.error(`The report queue could not be read: ${error.message}`);
  console.error(
    "Apply supabase/migrations/20261201150000_report_queue_health.sql and check the grant on public.report_queue_health.",
  );
  await writeGithubOutputs({ unreviewed: "unknown" });
  process.exit(1);
}

const latest = rows[0];
const verdict = evaluateReportQueue({
  unreviewed: latest?.["unreviewed"],
  oldestUnreviewedDays: latest?.["oldest_unreviewed_days"],
});

await writeGithubOutputs({ unreviewed: verdict.unreadable ? "unknown" : verdict.unreviewed });

if (verdict.unreadable) {
  console.error(verdict.message);
  process.exit(1);
}

console.log(verdict.message);

if (verdict.unreviewed > 0) {
  console.error(
    "Mark each handled report in the Supabase dashboard: update public.ai_reports set reviewed_at = now() where id = '…';",
  );
  console.error(
    "The purge then deletes it 90 days after that moment; until it is marked, it is kept.",
  );
}

process.exit(0);
