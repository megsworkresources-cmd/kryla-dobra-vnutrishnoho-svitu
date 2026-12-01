#!/usr/bin/env node
/**
 * Notices an hourly report dispatch that stopped reaching GitHub, without a password.
 *
 * `report-watch-dispatch` is a pg_cron job (migration `20261201193000`) that asks GitHub
 * to run `report-watch.yml` when a report is waiting, because GitHub's own scheduler runs
 * this repository's crons 12–15 hours late and the workflow's hourly `schedule` therefore
 * never fired. The job records each attempt in `public.report_watch_dispatches`, and the
 * view `public.report_watch_dispatch_health` exposes the last attempt, its status and how
 * many reports are waiting — no content, no account id, no token.
 *
 *   node scripts/report-watch-dispatch-health.mjs
 *
 * Exit codes: 0 when nothing is waiting or when a waiting report is being dispatched,
 * 1 when a report is waiting and the dispatch is missing, stale, or blocked by the
 * missing Vault secret. A green run with nothing waiting is the normal daily state.
 */
import { evaluateDispatchHealth } from "./report-watch-dispatch-core.mjs";
import { readPublicView } from "./public-view.mjs";

let rows;
try {
  rows = await readPublicView("report_watch_dispatch_health");
} catch (error) {
  console.error(`Dispatch health could not be read: ${error.message}`);
  console.error(
    "Apply supabase/migrations/20261201193000_report_watch_dispatch.sql and check the grant on public.report_watch_dispatch_health.",
  );
  process.exit(1);
}

const latest = rows[0];
const verdict = evaluateDispatchHealth({
  waiting: latest?.["waiting"],
  lastStatus: latest?.["last_status"],
  lastAttemptAt: latest?.["last_attempt_at"],
  lastDispatchAt: latest?.["last_dispatch_at"],
});

if (verdict.ok) {
  console.log(verdict.line);
  process.exit(0);
}

for (const problem of verdict.problems) console.error(`✗ ${problem}`);
console.error(
  "The hourly trigger is pg_cron job report-watch-dispatch; check it with: select jobname, schedule, active from cron.job where jobname = 'report-watch-dispatch';",
);
console.error(
  "And its attempts with: select dispatched_at, waiting, status, detail, request_id from public.report_watch_dispatches order by dispatched_at desc limit 10;",
);
console.error(
  "If the status is no_token, store a GitHub fine-grained token in Vault: select vault.create_secret('<token>', 'github_report_watch_token', 'Report watch hourly dispatch');",
);
process.exit(1);
