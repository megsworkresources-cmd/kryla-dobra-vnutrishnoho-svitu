/**
 * Whether the hourly production check is actually being asked to run, kept free of I/O so
 * the decision can be tested without a database.
 *
 * `deploy-health.yml` is dispatched by pg_cron job `deploy-health-dispatch` (every hour at
 * :47, migration `20261203033000`) because GitHub's own scheduler runs this repository's
 * crons 12–20 hours late, which leaves production verified only on push. That fixes
 * punctuality and creates one new silent failure: the job needs a GitHub token in Supabase
 * Vault, and without it nothing is dispatched at all.
 *
 * Unlike the report watch, there is no idle state to excuse: production is either being
 * verified on a clock or it is not, so a missing token and a stale dispatch are both red.
 */

/** A dispatch older than this means the hourly job stopped working. */
export const DISPATCH_MAX_AGE_HOURS = 2;

/**
 * @param {{
 *   lastStatus?: string | null,
 *   lastAttemptAt?: string | null,
 *   lastDispatchAt?: string | null,
 *   dispatches24h?: number,
 *   now?: number,
 *   maxAgeHours?: number,
 * }} [inputs]
 * @returns {{ ok: boolean, problems: string[], line: string }}
 */
export function evaluateDeployDispatchHealth({
  lastStatus,
  lastDispatchAt,
  dispatches24h,
  now = Date.now(),
  maxAgeHours = DISPATCH_MAX_AGE_HOURS,
} = {}) {
  // An empty view is a failure here, not a quiet pass: it means the migration that creates
  // the dispatcher has not been applied, so nothing is asking for the check to run.
  if (lastStatus === null || lastStatus === undefined) {
    return {
      ok: false,
      problems: [
        "No hourly deploy dispatch has ever been recorded, so production is only checked on push and on GitHub's late daily cron.",
      ],
      line: "",
    };
  }

  const problems = [];

  if (lastStatus === "no_token") {
    problems.push(
      "The hourly deploy dispatch has no GitHub token (Vault secret github_deploy_health_token or github_report_watch_token), so it cannot ask for the production check to run.",
    );
  } else {
    const dispatched = Date.parse(String(lastDispatchAt ?? ""));
    const ageHours = (now - dispatched) / 3_600_000;
    if (!Number.isFinite(dispatched)) {
      problems.push(
        "No hourly deploy dispatch has ever reached GitHub, so production is only checked on push.",
      );
    } else if (ageHours > maxAgeHours) {
      problems.push(
        `The last hourly deploy dispatch was ${Math.round(ageHours)} h ago; the pg_cron job is not running.`,
      );
    }
  }

  if (problems.length > 0) return { ok: false, problems, line: "" };

  const count = Number(dispatches24h);
  const counted = Number.isFinite(count) ? ` (${count} in the last 24 h)` : "";
  return {
    ok: true,
    problems: [],
    line: `Production is being verified hourly; the last dispatch reached GitHub${counted}.`,
  };
}
