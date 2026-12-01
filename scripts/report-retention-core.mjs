/**
 * Rules for the report retention promised on `/privacy` (C3.6.7): a report is
 * deleted no later than 90 days after it was reviewed. Kept free of I/O so the
 * decision can be unit tested; `scripts/purge-reports.mjs` does the deleting and
 * `supabase/migrations/20261201100000_ai_report_retention.sql` owns the SQL.
 */

/** Days between finishing a review and deleting the report. */
export const RETENTION_DAYS = 90;

/** Guard rail for the setting: not shorter than a day, not longer than ten years. */
export const MAX_RETENTION_DAYS = 3650;

/**
 * @param {string | number | undefined | null} value
 * @param {number} [fallback]
 * @returns {number}
 */
export function retainDays(value, fallback = RETENTION_DAYS) {
  const parsed = Number.parseInt(String(value ?? ""), 10);
  if (!Number.isFinite(parsed) || parsed < 1 || parsed > MAX_RETENTION_DAYS) return fallback;
  return parsed;
}

/**
 * How stale a recorded run may be before the daily job is presumed dead. The job runs
 * every day at 04:13 UTC, so a run that is older than this did not happen at all.
 */
export const HEALTH_MAX_AGE_HOURS = 36;

/**
 * Whether the last recorded purge run looks healthy. The purge is scheduled inside the
 * database with pg_cron, so a failure has no runner to turn red: the job records each
 * run in `report_retention_runs`, and this decides whether the latest record is good
 * enough. Kept free of I/O so the daily check is testable without a database.
 *
 * `retainDays` is the window the scheduled job actually recorded. The promise on
 * `/privacy` is 90 days, so a job that quietly purges after 120 would pass a status-only
 * check while being wrong.
 *
 * @param {{ status?: string, ranAt?: string | Date, retainDays?: number | string | null, expectedDays?: number, now?: Date, maxAgeHours?: number }} [inputs]
 * @returns {{ ok: boolean, problems: string[], line: string | null }}
 */
export function evaluateRetentionHealth({
  status,
  ranAt,
  retainDays,
  expectedDays = RETENTION_DAYS,
  now = new Date(),
  maxAgeHours = HEALTH_MAX_AGE_HOURS,
} = {}) {
  if (!status || !ranAt) {
    return { ok: false, problems: ["the scheduled purge has never recorded a run"], line: null };
  }
  const at = ranAt instanceof Date ? ranAt : new Date(ranAt);
  if (Number.isNaN(at.getTime())) {
    return {
      ok: false,
      problems: [`the last run has an unreadable timestamp (${String(ranAt)})`],
      line: null,
    };
  }
  const ageHours = (now.getTime() - at.getTime()) / 3_600_000;
  const problems = [];
  if (status !== "ok") problems.push(`the last scheduled purge recorded "${status}"`);
  if (retainDays !== undefined && retainDays !== null && Number(retainDays) !== expectedDays) {
    problems.push(
      `the scheduled purge uses a ${Number(retainDays)}-day window but /privacy promises ${expectedDays} days`,
    );
  }
  if (ageHours > maxAgeHours) {
    problems.push(
      `the last recorded run is ${Math.floor(ageHours)} h old, more than the ${maxAgeHours} h allowed`,
    );
  }
  return {
    ok: problems.length === 0,
    problems,
    line: `Last scheduled purge: ${status} at ${at.toISOString()}.`,
  };
}

/**
 * What the run deleted, and whether anything is waiting too long for a person.
 * Unreviewed rows are never deleted — they are evidence — so an old one is a
 * failure of the run, not something the purge can quietly clean up.
 *
 * @param {{ deleted: number, unreviewed: number, oldestUnreviewedDays: number, retainDays?: number }} inputs
 * @returns {{ ok: boolean, lines: string[], problems: string[] }}
 */
export function retentionSummary({
  deleted,
  unreviewed,
  oldestUnreviewedDays,
  retainDays = RETENTION_DAYS,
}) {
  const readable = [deleted, unreviewed, oldestUnreviewedDays].every((value) =>
    Number.isFinite(Number(value)),
  );
  if (!readable) {
    return { ok: false, lines: [], problems: ["could not read the report counts"] };
  }

  const removed = Number(deleted);
  const waiting = Number(unreviewed);
  const oldest = Number(oldestUnreviewedDays);
  const lines = [
    `Deleted ${removed} reviewed report(s) older than ${retainDays} days.`,
    waiting === 0
      ? "No report is waiting for review."
      : `${waiting} report(s) waiting for review, oldest ${oldest} day(s) old.`,
  ];

  const problems = [];
  if (waiting > 0 && oldest > retainDays) {
    problems.push(
      `${waiting} report(s) have been waiting for review longer than ${retainDays} days and were not deleted: unreviewed rows are never purged. Read and mark them in the dashboard, or delete them by hand.`,
    );
  }
  return { ok: problems.length === 0, lines, problems };
}
