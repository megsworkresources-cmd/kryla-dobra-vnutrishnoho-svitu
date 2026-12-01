/**
 * How the report queue check decides what to say, kept free of I/O so the hourly watch
 * can be tested without a database.
 *
 * There is deliberately no "overdue" exit code: a waiting report keeps one GitHub issue
 * open until a person marks it reviewed, and a failing run every hour would only teach
 * people to ignore the alarm. The age of the oldest report is in the message and in the
 * issue body, so urgency stays visible without turning into noise.
 */

/**
 * @param {{ unreviewed?: number, oldestUnreviewedDays?: number }} [inputs]
 * @returns {{ unreadable: boolean, unreviewed: number, oldestDays: number, message: string }}
 */
export function evaluateReportQueue({ unreviewed, oldestUnreviewedDays } = {}) {
  const waiting = Number(unreviewed);
  const oldest = Number(oldestUnreviewedDays ?? 0);

  if (!Number.isFinite(waiting) || waiting < 0 || !Number.isFinite(oldest) || oldest < 0) {
    return {
      unreadable: true,
      unreviewed: 0,
      oldestDays: 0,
      message: "The report queue could not be read.",
    };
  }

  if (waiting === 0) {
    return {
      unreadable: false,
      unreviewed: 0,
      oldestDays: 0,
      message: "No report is waiting for review.",
    };
  }

  return {
    unreadable: false,
    unreviewed: waiting,
    oldestDays: oldest,
    message: `${waiting} report(s) waiting for review, oldest ${oldest} day(s) old.`,
  };
}
