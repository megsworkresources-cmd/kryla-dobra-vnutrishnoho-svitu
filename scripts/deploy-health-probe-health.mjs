#!/usr/bin/env node
/**
 * Notices a production probe that stopped, or a live site that fell behind main, without a
 * password.
 *
 * `deploy-health-probe` is a pg_cron job (migrations `20261203042000` and
 * `20261203220000`) that fetches production's `/version.json`, main's head from GitHub's
 * public API, the six app pages, `/offline.html`, `/manifest.webmanifest` and `/sw.js` (for
 * both precache markers) every 15 minutes at :02, :17, :32 and :47, then compares them — no
 * GitHub token and no workflow dispatch, so nothing can be blocked by a missing Vault
 * secret. `deploy-health-alert` (`20261203070000`) posts a bad verdict to
 * the Vault webhook `deploy_alert_webhook_url` within minutes, so it does not wait for the
 * next push or the late daily run. The view `public.deploy_health_probe_health` exposes the
 * last settled verdict, the day's counts and whether that webhook exists: two public commit
 * shas, a verdict and a boolean, never page content or account data.
 *
 *   node scripts/deploy-health-probe-health.mjs
 *
 * Exit codes: 0 when production is the commit main says it is (or the only difference is a
 * merge too recent to have shipped); 1 when the job stopped, production is stale, the site
 * did not answer, or GitHub's answer could not be read.
 */
import { evaluateDeployProbeHealth } from "./deploy-health-probe-core.mjs";
import { readPublicView } from "./public-view.mjs";

let rows;
try {
  rows = await readPublicView("deploy_health_probe_health");
} catch (error) {
  console.error(`Probe health could not be read: ${error.message}`);
  console.error(
    "Apply supabase/migrations/20261203042000_deploy_health_probe.sql and check the grant on public.deploy_health_probe_health.",
  );
  process.exit(1);
}

const latest = rows[0];
const verdict = evaluateDeployProbeHealth({
  lastStatus: latest?.["last_status"],
  lastProbeAt: latest?.["last_probe_at"],
  lastCheckedAt: latest?.["last_checked_at"],
  lastDeployedCommit: latest?.["last_deployed_commit"],
  lastMainCommit: latest?.["last_main_commit"],
  lastMainCommittedAt: latest?.["last_main_committed_at"],
  lastDetail: latest?.["last_detail"],
  probes24h: latest?.["probes_24h"],
  inSync24h: latest?.["in_sync_24h"],
  alertChannel: latest?.["alert_channel"],
  lastAlertStatus: latest?.["last_alert_status"],
});

if (verdict.ok) {
  console.log(verdict.line);
  process.exit(0);
}

for (const problem of verdict.problems) console.error(`✗ ${problem}`);
console.error(
  "The probe is pg_cron job deploy-health-probe; check it with: select jobname, schedule, active from cron.job where jobname like 'deploy-health-probe%';",
);
console.error(
  "And its answers with: select fired_at, settled_at, status, deployed_commit, main_commit, route_http, detail from public.deploy_health_probes order by fired_at desc limit 10;",
);
console.error(
  "To hear about a bad verdict within minutes, store a webhook in Vault: select vault.create_secret('<webhook-url>', 'deploy_alert_webhook_url', 'Deploy health alerts');",
);
console.error(
  "Then check delivery with: select attempted_at, kind, status, http_status, detail from public.deploy_health_alerts order by attempted_at desc limit 10;",
);
process.exit(1);
