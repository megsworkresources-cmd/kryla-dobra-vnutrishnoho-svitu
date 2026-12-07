/**
 * Whether the production probe is doing its job, kept free of I/O so the decision can be
 * tested without a database.
 *
 * pg_cron job `deploy-health-probe` (migration `20261203042000`) fetches production's
 * `/version.json` and main's head from GitHub's public API every 15 minutes at :02, :17,
 * :32 and :47 (`20261203220000`), and
 * `deploy-health-probe-settle` records the answer as one `deploy_health_probes` row. That
 * replaces a `workflow_dispatch` which needed an "Actions: write" token in Vault — a token
 * that never existed, so production was in fact checked only on push.
 *
 * `deploy-health-alert` (`20261203070000`) then posts a bad verdict to the webhook in Vault
 * `deploy_alert_webhook_url` within minutes, so the verdict does not wait for the next push
 * or the late daily run. That needs a URL, not a PAT — and when the URL is missing the
 * probe still records `no_channel`, which this reports instead of passing quietly.
 *
 * The same probe also fetches six real pages (home, world map, story, games, clouds and
 * resources) and requires a 200 whose HTML still carries that page's `<title>`
 * (`20261203090000`, extended from two pages in `20261204120000`), so a commit that shipped
 * but no longer renders settles `broken` instead of passing as current — including when only
 * a child route broke. It fetches `/sw.js` in the same pass (`20261206120000`) and requires
 * that worker to still precache `offline.html` and `manifest.webmanifest`: a build that
 * shipped the preview kill switch answers every page and `/version.json` normally while
 * offline reopening is dead, so without this check the probe would call it `in_sync`.
 * It also fetches `offline.html` and `manifest.webmanifest` themselves (`20261207090000`):
 * a worker that precaches entries which 404 still installs, so naming a file is not serving
 * it, and the probe would otherwise call that offline app healthy.
 *
 * There is no idle state here: production is either being compared with main on a clock or
 * it is not, so a stopped job, a live site that fell behind and an unreadable GitHub answer
 * are all red. The one exception is a merge that landed minutes ago: `behind` is only a
 * failure once the commit is old enough that its build should have shipped.
 */

/**
 * A probe older than this means the quarter-hourly job stopped firing. Three missed slots
 * and nine settle passes: one slow or dropped request is absorbed, a stopped job is not.
 * The same 45 minutes `deploy-health-alert` waits before it calls a probe stale.
 */
export const PROBE_MAX_AGE_MINUTES = 45;

/** A commit this recent may still be building; `behind` is a failure after it. */
export const BEHIND_GRACE_MINUTES = 45;

const short = (commit) => String(commit ?? "").slice(0, 7) || "(unknown)";

const parse = (value) => {
  const parsed = Date.parse(String(value ?? ""));
  return Number.isFinite(parsed) ? parsed : null;
};

const minutesSince = (at, now) =>
  at === null ? null : Math.max(0, Math.round((now - at) / 60_000));

/**
 * @param {{
 *   lastStatus?: string | null,
 *   lastProbeAt?: string | null,
 *   lastCheckedAt?: string | null,
 *   lastDeployedCommit?: string | null,
 *   lastMainCommit?: string | null,
 *   lastMainCommittedAt?: string | null,
 *   lastDetail?: string | null,
 *   probes24h?: number,
 *   inSync24h?: number,
 *   alertChannel?: boolean | null,
 *   lastAlertStatus?: string | null,
 *   now?: number,
 *   maxAgeMinutes?: number,
 *   behindGraceMinutes?: number,
 * }} [inputs]
 * @returns {{ ok: boolean, problems: string[], line: string }}
 */
export function evaluateDeployProbeHealth({
  lastStatus,
  lastProbeAt,
  lastCheckedAt,
  lastDeployedCommit,
  lastMainCommit,
  lastMainCommittedAt,
  lastDetail,
  probes24h,
  inSync24h,
  alertChannel,
  lastAlertStatus,
  now = Date.now(),
  maxAgeMinutes = PROBE_MAX_AGE_MINUTES,
  behindGraceMinutes = BEHIND_GRACE_MINUTES,
} = {}) {
  // A failure that reaches nobody is the failure this check exists to prevent, so a red
  // verdict also has to say whether `deploy-health-alert` could deliver it.
  const delivery = (problems) => {
    if (alertChannel === false) {
      return [
        ...problems,
        "No alert webhook is configured, so this would still only be seen at the next push: store one in Vault as deploy_alert_webhook_url.",
      ];
    }
    if (lastAlertStatus === "failed") {
      return [
        ...problems,
        "The alert webhook is configured but rejected its last message; check deploy_alert_webhook_url and the recent rows in public.deploy_health_alerts.",
      ];
    }
    return problems;
  };
  const fail = (problems) => ({ ok: false, problems: delivery(problems), line: "" });

  // An empty view is a failure, not a quiet pass: it means the migration has not been
  // applied, so nothing is comparing production with main.
  const fired = parse(lastProbeAt);
  if (fired === null) {
    return fail([
      "The production probe has never run, so nothing is comparing production with main between pushes.",
    ]);
  }

  const probeAgeMinutes = (now - fired) / 60_000;
  if (probeAgeMinutes > maxAgeMinutes) {
    return fail([
      `The last production probe was ${Math.round(probeAgeMinutes)} min ago; pg_cron job deploy-health-probe is not running.`,
    ]);
  }

  const checkedAt = parse(lastCheckedAt);
  if (!lastStatus || checkedAt === null) {
    return fail([
      "The production probe fired but never settled, so production has not been compared with main.",
    ]);
  }

  const checkedMinutes = minutesSince(checkedAt, now);
  const count = Number(probes24h);
  const counted = Number.isFinite(count)
    ? ` (${Number(inSync24h) || 0} of ${count} probes in the last 24 h matched)`
    : "";
  const detail = String(lastDetail ?? "").trim();
  const because = detail ? `: ${detail}` : "";

  switch (lastStatus) {
    case "in_sync":
      return {
        ok: true,
        problems: [],
        line: `Production serves ${short(lastDeployedCommit)}, main's head, checked ${checkedMinutes} min ago${counted}.`,
      };

    case "behind": {
      // A merge that just landed is still building; the push run covers that window. A
      // commit older than the grace period should have shipped, so this is the stale case.
      const committed = parse(lastMainCommittedAt);
      const behindMinutes = minutesSince(committed, now);
      const message = `Production serves ${short(lastDeployedCommit)} but main is ${short(lastMainCommit)}`;
      if (behindMinutes !== null && behindMinutes > behindGraceMinutes) {
        const age =
          behindMinutes >= 120 ? `${Math.round(behindMinutes / 60)} h` : `${behindMinutes} min`;
        return fail([`${message}, whose merge is ${age} old — the deployment is stale.`]);
      }
      return {
        ok: true,
        problems: [],
        line: `${message}; the merge is recent, so the build is most likely still in flight.`,
      };
    }

    case "unreachable":
      return fail([
        `Production did not serve a commit from /version.json${because} — the site is down, the file is missing, or it is serving another build.`,
      ]);

    case "broken":
      return fail([
        `A production check failed${because} — the commit is current, but its build is broken.`,
      ]);

    case "unknown":
      return fail([
        `The production probe could not read main's head${because}, so it cannot tell whether production is current.`,
      ]);

    default:
      return fail([
        `The last production probe settled as ${lastStatus}, which is not a state this check understands.`,
      ]);
  }
}
