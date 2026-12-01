/**
 * Threshold logic for the sign-up watch, kept free of I/O so it can be unit tested.
 * `scripts/signup-watch.mjs` reads the counts from the database.
 */

/** Accounts created in one hour before the run is treated as a wave. */
export const DEFAULT_HOURLY_MAX = 20;

/** Accounts created in one day before the run is treated as a wave. */
export const DEFAULT_DAILY_MAX = 120;

/**
 * @param {{ lastHour: number, lastDay: number, hourlyMax?: number, dailyMax?: number }} inputs
 * @returns {{ ok: boolean, problems: string[] }}
 */
export function signupVerdict({ lastHour, lastDay, hourlyMax, dailyMax }) {
  const hourly = Number.isFinite(hourlyMax) ? hourlyMax : DEFAULT_HOURLY_MAX;
  const daily = Number.isFinite(dailyMax) ? dailyMax : DEFAULT_DAILY_MAX;

  if (!Number.isFinite(lastHour) || !Number.isFinite(lastDay)) {
    return { ok: false, problems: ["could not read the account counts"] };
  }

  const problems = [];
  if (lastHour > hourly) problems.push(`${lastHour} accounts in the last hour (limit ${hourly})`);
  if (lastDay > daily) problems.push(`${lastDay} accounts in the last 24 hours (limit ${daily})`);
  return { ok: problems.length === 0, problems };
}

/**
 * @param {string | undefined} value
 * @param {number} fallback
 */
export function threshold(value, fallback) {
  const parsed = Number.parseInt(value ?? "", 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}
