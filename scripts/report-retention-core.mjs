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
