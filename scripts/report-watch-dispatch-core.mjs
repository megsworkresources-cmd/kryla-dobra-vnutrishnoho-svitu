/**
 * Whether the hourly report dispatch is actually working, kept free of I/O so the
 * decision can be tested without a database.
 *
 * The dispatch runs in pg_cron (`report-watch-dispatch`, every hour at :07) because
 * GitHub's own scheduler runs this repository's crons 12–15 hours late, which is why the
 * workflow's hourly schedule never fired. That fixes punctuality and creates one new
 * silent failure: the job needs a GitHub token in Supabase Vault, and without it a
 * waiting report produces only a `no_token` row nobody reads. This evaluator is what
 * turns that state into a red check.
 */

/** A dispatch older than this while a report waits means the hourly job stopped working. */
export const DISPATCH_MAX_AGE_HOURS = 2;

/**
 * @param {{
 *   waiting?: number,
 *   lastStatus?: string | null,
 *   lastAttemptAt?: string | null,
 *   lastDispatchAt?: string | null,
 *   now?: number,
 *   maxAgeHours?: number,
 * }} [inputs]
 * @returns {{ ok: boolean, waiting: number, problems: string[], line: string }}
 */
export function evaluateDispatchHealth({
  waiting,
  lastStatus,
  lastDispatchAt,
  now = Date.now(),
  maxAgeHours = DISPATCH_MAX_AGE_HOURS,
} = {}) {
  const count = Number(waiting);

  if (!Number.isFinite(count) || count < 0) {
    return {
      ok: false,
      waiting: 0,
      problems: ["The dispatch health view could not be read."],
      line: "",
    };
  }

  if (count === 0) {
    return {
      ok: true,
      waiting: 0,
      problems: [],
      line: "No report is waiting; the hourly dispatch is idle.",
    };
  }

  const problems = [];

  if (lastStatus === "no_token") {
    problems.push(
      "A report is waiting, but the hourly dispatch has no GitHub token (vault secret github_report_watch_token), so it cannot ask for the watch to run.",
    );
  } else {
    const dispatched = Date.parse(String(lastDispatchAt ?? ""));
    const ageHours = (now - dispatched) / 3_600_000;
    if (!Number.isFinite(dispatched)) {
      problems.push(
        "A report is waiting, but no hourly dispatch has ever reached GitHub, so nothing is watching it.",
      );
    } else if (ageHours > maxAgeHours) {
      problems.push(
        `A report is waiting, but the last hourly dispatch was ${Math.round(ageHours)} h ago; the job is not running.`,
      );
    }
  }

  if (problems.length > 0) {
    return { ok: false, waiting: count, problems, line: "" };
  }

  return {
    ok: true,
    waiting: count,
    problems: [],
    line: `${count} report(s) waiting; the hourly dispatch is reaching GitHub.`,
  };
}
