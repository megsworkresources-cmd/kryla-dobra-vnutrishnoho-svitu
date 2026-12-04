/**
 * Whether the two jobs that deliver an alert are still delivering, and whether the verdict
 * on record has ever reached one. Kept free of I/O so the decision can be tested without a
 * database.
 *
 * `deploy-health-alert` (migration `20261203070000`, every five minutes at :03) posts a bad
 * probe verdict; `client-error-alert` (`20261203230000`, at :01) posts a jump in the
 * client-error rate. Both write a row per attempt, and until now nothing watched those rows:
 * a job that stopped firing simply stopped adding them, `last_alert_status` stayed at
 * whatever it last said, and every other check stayed green while an outage reached nobody.
 *
 * Two rules, both read from `public.deploy_alert_pipeline_health`:
 *
 *   * a job is stale when it has not started for `JOB_SILENCE_MINUTES` (four missed slots of
 *     a five-minute job), when it is paused or missing, when its last completed run failed,
 *     or when a run has been `running` for `JOB_STUCK_MINUTES` — both functions finish in
 *     seconds, so a run that has not ended is hung, not slow;
 *   * a bad verdict is unalerted when no alert row of that kind exists inside the
 *     `REPEAT_WINDOW_MINUTES` the functions themselves wait before repeating one. The
 *     comparison uses that window rather than "a row after this probe" because a probe
 *     settles every 15 minutes while an incident persists, and a correctly deduplicated
 *     incident would otherwise read as unalerted. A verdict younger than
 *     `VERDICT_GRACE_MINUTES` is not judged at all: the job has two slots to speak.
 *
 * The view reports a client-error jump only once its window has been visible for ten
 * minutes, so the same grace applies there without duplicating the rate rule in JavaScript.
 *
 * The fourth rule is for this check's own blind spot: it only runs on a push, and GitHub's
 * `schedule` runs 12–15 h late. So the dead-job half now also runs in the database —
 * `alert_alert_jobs()` (`20261204150000`) rides in the probe job every quarter-hour — and
 * its heartbeat is what this check reads to know that watcher itself still runs.
 *
 * The third rule is for the drill: an interrupted run leaves its probe, its alerts and its
 * client-error counter (`/__drill` in `client_error_events`) behind. The counter is left out
 * of the real rate by `client_error_alert_kind()` (`20261204140000`) unless the caller set
 * `tykhe.drill` for its own transaction, so it can no longer page anyone; any leftover is
 * still red until the next `bun run drill:deploy-alert` sweeps it.
 */

/** Four missed slots of a five-minute job. One slow or dropped run is absorbed. */
export const JOB_SILENCE_MINUTES = 20;

/** Both functions finish in seconds; a run still open after this is hung. */
export const JOB_STUCK_MINUTES = 10;

/** The alert jobs run every five minutes; a fresh verdict gets two slots before it is late. */
export const VERDICT_GRACE_MINUTES = 10;

/** The functions' own six-hour repeat window, plus half an hour of slack for a late run. */
export const REPEAT_WINDOW_MINUTES = 6 * 60 + 30;

const parse = (value) => {
  const parsed = Date.parse(String(value ?? ""));
  return Number.isFinite(parsed) ? parsed : null;
};

const minutesSince = (at, now) => Math.max(0, Math.round((now - at) / 60_000));

const hours = (minutes) => (minutes >= 120 ? `${Math.round(minutes / 60)} h` : `${minutes} min`);

const count = (value) => {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
};

/**
 * @param {Record<string, unknown>} row one row of `public.deploy_alert_pipeline_health`
 * @param {{ now?: number }} [options]
 * @returns {{ ok: boolean, problems: string[], line: string }}
 */
export function evaluateAlertPipelineHealth(row = {}, { now = Date.now() } = {}) {
  const problems = [];

  /** @param {{label: string, job: string, exists: unknown, active: unknown, startedAt: unknown, status: unknown, runningSince: unknown}} job */
  const checkJob = ({ label, job, exists, active, startedAt, status, runningSince }) => {
    if (exists === false) {
      return problems.push(
        `${label} (${job}) is not scheduled at all, so a bad verdict is recorded and reaches nobody. Apply supabase/migrations/20261204110000_alert_pipeline_watch.sql or reschedule the job.`,
      );
    }
    if (active === false) {
      return problems.push(
        `${label} (${job}) is scheduled but paused, so nothing it should post is being posted.`,
      );
    }
    const started = parse(startedAt);
    if (started === null) {
      return problems.push(
        `${label} (${job}) has never run, so nothing it should post has been posted. It fires every five minutes; check cron.job and the migration that schedules it.`,
      );
    }
    const silent = minutesSince(started, now);
    if (silent > JOB_SILENCE_MINUTES) {
      problems.push(
        `${label} (${job}) last started ${silent} min ago; it runs every five minutes, so it has stopped firing and a bad verdict is not reaching anyone.`,
      );
    }
    if (String(status ?? "") === "failed") {
      problems.push(
        `${label} (${job}) last completed run failed, so it did not post what it should have; return_message in cron.job_run_details says why.`,
      );
    }
    const running = parse(runningSince);
    if (running !== null && minutesSince(running, now) > JOB_STUCK_MINUTES) {
      problems.push(
        `${label} (${job}) has a run that started ${minutesSince(running, now)} min ago and has not finished; both alert functions take seconds, so that run is hung.`,
      );
    }
  };

  checkJob({
    label: "The deploy alert job",
    job: "deploy-health-alert",
    exists: row["deploy_alert_job_exists"],
    active: row["deploy_alert_job_active"],
    startedAt: row["deploy_alert_last_started_at"],
    status: row["deploy_alert_last_status"],
    runningSince: row["deploy_alert_running_since"],
  });

  checkJob({
    label: "The client-error alert job",
    job: "client-error-alert",
    exists: row["client_error_alert_job_exists"],
    active: row["client_error_alert_job_active"],
    startedAt: row["client_error_alert_last_started_at"],
    status: row["client_error_alert_last_status"],
    runningSince: row["client_error_alert_running_since"],
  });

  // The verdict currently on record, judged only once the job has had its two slots.
  const kind = row["deploy_verdict_kind"] ? String(row["deploy_verdict_kind"]) : null;
  const since = parse(row["deploy_verdict_since"]);
  const deployAlertAt = parse(row["deploy_verdict_alert_at"]);
  if (kind !== null && (since === null || minutesSince(since, now) >= VERDICT_GRACE_MINUTES)) {
    if (deployAlertAt === null) {
      problems.push(
        `Production's verdict is ${kind} and no ${kind} alert has ever been attempted, so the job and the function disagree about whether anyone should be told.`,
      );
    } else {
      const age = minutesSince(deployAlertAt, now);
      if (age > REPEAT_WINDOW_MINUTES) {
        problems.push(
          `Production's verdict is ${kind} and the last ${kind} alert was attempted ${hours(age)} ago, past the six-hour repeat, so the alert job is not running its function or the function is returning early.`,
        );
      }
    }
  }

  if (row["client_error_jump"] === true) {
    const clientAlertAt = parse(row["client_error_alert_at"]);
    if (clientAlertAt === null) {
      problems.push(
        "Client errors are at a jump rate and no client-error alert has ever been attempted, so the page is reporting failures that reach nobody.",
      );
    } else {
      const age = minutesSince(clientAlertAt, now);
      if (age > REPEAT_WINDOW_MINUTES) {
        problems.push(
          `Client errors are at a jump rate and the last client-error alert was attempted ${hours(age)} ago, past the six-hour repeat.`,
        );
      }
    }
  }

  // The counter is the drill's own report in `client_error_events`, and `client-error-alert`
  // reads that table: a leftover one can push the real rate over the threshold on its own.
  const leftovers =
    count(row["drill_probes"]) +
    count(row["drill_alerts"]) +
    count(row["drill_client_alerts"]) +
    count(row["drill_events"]);
  if (leftovers > 0) {
    problems.push(
      `An interrupted drill left ${count(row["drill_probes"])} probe(s), ${count(row["drill_alerts"])} deploy alert(s), ${count(row["drill_client_alerts"])} client-error alert(s) and ${count(row["drill_events"])} client-error counter(s) behind; the next \`bun run drill:deploy-alert\` removes them, and until then a synthetic verdict is in the real history (the real rate leaves the counters out).`,
    );
  }

  // The watcher lives in the probe job, which runs every quarter-hour under pg_cron; its
  // heartbeat is the only thing that says the watcher itself still runs. GitHub's schedule
  // runs 12–15 h late, so this check is the one that can notice the watcher stopped.
  const watchAt = parse(row["watch_last_attempted_at"]);
  if (watchAt === null) {
    problems.push(
      "The alert-job watcher has never run, so nothing is watching the alert jobs between pushes.",
    );
  } else {
    const age = minutesSince(watchAt, now);
    if (age > JOB_SILENCE_MINUTES) {
      problems.push(
        `The alert-job watcher last ran ${hours(age)} ago; the probe job that carries it is not running, so a stopped alert job would only be seen at the next push.`,
      );
    }
  }

  if (problems.length > 0) return { ok: false, problems, line: "" };

  const deployAge = minutesSince(parse(row["deploy_alert_last_started_at"]), now);
  const clientAge = minutesSince(parse(row["client_error_alert_last_started_at"]), now);
  const state =
    kind === null
      ? "production is in sync, so there is nothing to deliver"
      : `production's ${kind} verdict has an alert behind it`;
  return {
    ok: true,
    problems: [],
    line: `Both alert jobs are firing (deploy-health-alert ${deployAge} min ago, client-error-alert ${clientAge} min ago), and ${state}.`,
  };
}
