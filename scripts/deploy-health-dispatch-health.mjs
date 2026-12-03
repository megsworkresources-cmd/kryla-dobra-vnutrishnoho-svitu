#!/usr/bin/env node
/**
 * Notices an hourly deploy-health dispatch that stopped reaching GitHub, without a password.
 *
 * `deploy-health-dispatch` is a pg_cron job (migration `20261203033000`) that asks GitHub to
 * run `deploy-health.yml` every hour at :47, because GitHub's own scheduler runs this
 * repository's crons 12–20 hours late and the workflow's daily 06:17 schedule therefore
 * leaves production unverified between pushes. The job records each attempt in
 * `public.deploy_health_dispatches`, and the view `public.deploy_health_dispatch_health`
 * exposes the last attempt, its status and the day's count — no content, no account data,
 * no token.
 *
 *   node scripts/deploy-health-dispatch-health.mjs
 *
 * Exit codes: 0 when the hourly dispatch is reaching GitHub; 1 when it has never run, is
 * stale, or is blocked by the missing Vault token. There is no "nothing to do" state: a
 * production check that is not being dispatched is the failure this reports.
 */
import { evaluateDeployDispatchHealth } from "./deploy-health-dispatch-core.mjs";
import { readPublicView } from "./public-view.mjs";

let rows;
try {
  rows = await readPublicView("deploy_health_dispatch_health");
} catch (error) {
  console.error(`Dispatch health could not be read: ${error.message}`);
  console.error(
    "Apply supabase/migrations/20261203033000_deploy_health_dispatch.sql and check the grant on public.deploy_health_dispatch_health.",
  );
  process.exit(1);
}

const latest = rows[0];
const verdict = evaluateDeployDispatchHealth({
  lastStatus: latest?.["last_status"],
  lastDispatchAt: latest?.["last_dispatch_at"],
  dispatches24h: latest?.["dispatches_24h"],
});

if (verdict.ok) {
  console.log(verdict.line);
  process.exit(0);
}

for (const problem of verdict.problems) console.error(`✗ ${problem}`);
console.error(
  "The hourly trigger is pg_cron job deploy-health-dispatch; check it with: select jobname, schedule, active from cron.job where jobname = 'deploy-health-dispatch';",
);
console.error(
  "And its attempts with: select dispatched_at, status, detail, request_id from public.deploy_health_dispatches order by dispatched_at desc limit 10;",
);
console.error(
  "If the status is no_token, store a GitHub fine-grained token with Actions: write in Vault: select vault.create_secret('<token>', 'github_deploy_health_token', 'Deploy health hourly dispatch');",
);
process.exit(1);
