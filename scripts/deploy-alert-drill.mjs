#!/usr/bin/env node
/**
 * Drills both alert paths that post to `deploy_alert_webhook_url`, so "does a bad verdict (or a
 * broken page) still reach me?" has an answer in one command after the webhook or its Vault
 * secret changes.
 *
 *   bun run drill:deploy-alert
 *   SUPABASE_DB_PASSWORD='...' bun run drill:deploy-alert
 *   node scripts/deploy-alert-drill.mjs --timeout 120
 *   (Ctrl-C at any point during the wait still removes the rows; see below.)
 *
 * What it does, in the order each pipeline does it:
 *
 *   1. posts one real client-error report to `/client-errors` on production, exactly as the
 *      page does, and requires the counter in `client_error_events` to show for it — the
 *      route answers 204 even when the write failed, so a status code alone proves nothing;
 *   2. inserts one synthetic settled probe with status `behind`, a main merge an hour old and
 *      two made-up commits — the same row shape `deploy-health-probe-settle` writes;
 *   3. calls `public.alert_deploy_health()` itself, the function pg_cron job
 *      `deploy-health-alert` runs, so the real verdict, cooldown, channel detection, message
 *      body and pg_net POST are all exercised;
 *   4. inserts one synthetic client-error counter big enough for `client_error_alert_kind()`
 *      to call it a jump, and calls `public.alert_client_errors()` — the function job
 *      `client-error-alert` runs — because that path has its own cooldown and its own
 *      message, and posts to the same URL in a different body shape;
 *   5. waits for pg_net's answer to each and fails unless the webhook accepted both (2xx: 200
 *      on Slack, ntfy and Google Chat, 204 on Discord);
 *   6. removes both alerts, the probe, the synthetic counters and the pg_net responses in a
 *      single statement, so no cron job can see the drill rows without the drill alert or
 *      report a recovery the drill caused.
 *
 * The probes and alerts are marked (`drill:` in a deploy detail, route `/__drill` in a
 * client-error counter, and `[drill] ` at the start of both messages), so a drill can never be
 * mistaken for an incident, and a later run removes anything an interrupted earlier run left
 * behind — a synthetic `behind` probe would otherwise sit at the top of `deploy_health_probes`
 * and be alerted on for real, and a leftover counter would keep the client-error rate inflated.
 *
 * Ctrl-C and SIGTERM are handled rather than left to kill the process: the wait stops at once,
 * the same single-statement cleanup runs, and only then does the drill exit with 130 or 143.
 * The leftover sweep above stays for SIGKILL and for a cleanup that could not reach the
 * database; a second Ctrl-C is the escape hatch for that case and says so.
 *
 * It refuses to run while an earlier real `behind` alert is inside its cooldown: the function
 * would return `recent` and send nothing, so the drill would prove nothing. A real incident
 * that is currently open is not a reason to skip the drill, only to expect the alert job to
 * speak about it again afterwards; the drill touches its own rows only.
 *
 * The connection string is read from SUPABASE_DB_URL, LOVABLE_DB_MIGRATION_URL, POSTGRES_URL
 * or DATABASE_URL; when none is set but SUPABASE_DB_PASSWORD is, the pooler URI is assembled
 * from it and the project ref, as `scripts/schema-drift.mjs` does. It is never printed, and
 * neither is the webhook URL: the drill only learns whether one exists.
 */
import { parseArgs } from "node:util";
import postgres from "postgres";
import { siteUrl } from "./site-url.mjs";

for (const file of [".env.local", ".env"]) {
  try {
    process.loadEnvFile?.(file);
  } catch {
    // A missing file is fine: the check below reports that it is not configured.
  }
}

/** The probe detail, which the alert message quotes as its note. */
const PROBE_NOTE = "drill: production serves aaaaaaa, main is bbbbbbb";
/** How the synthetic probe is recognised, both by this run and by the next one. */
const PROBE_MARKER = "drill:%";
/**
 * How this drill's messages are recognised: both alert functions prefix a drill message with
 * `[drill] `, the same text a person sees on the lock screen. It is also the cleanup marker.
 */
const DRILL_PREFIX = "[drill] ";
const ALERT_MARKER = "[drill]%";
/**
 * The synthetic client-error counter's kind and route. `/__drill` cannot be an app route (the
 * double underscore is reserved for this), so the counter is unmistakable and
 * `client_error_alert_kind()` names it in the message it sends — which is what marks the
 * message as a drill.
 */
const CLIENT_KIND = "chunk";
const CLIENT_ROUTE = "/__drill";
/** The same prefix, since the client-error function marks a drill the same way. */
const CLIENT_ALERT_MARKER = "[drill]%";
/**
 * Where the page reports a crash, and the report the intake step posts. The handler answers
 * 204 whether or not `record_client_error` wrote anything (a beacon must never make the page
 * wait), so the drill checks the counter instead of trusting the status. The route is the
 * same `/__drill` the client-error leg counts on, so one cleanup removes both.
 */
const BEACON_PATH = "/client-errors";

/** The grace `deploy_health_alert_kind()` gives a merge before `behind` is an outage. */
const BEHIND_GRACE_MINUTES = 45;
// The canonical origin, from scripts/site-url.mjs, so the drill posts where the probe looks.
const SITE = siteUrl();

/**
 * The cooldown both `alert_deploy_health()` and `alert_client_errors()` apply: a failed send
 * is retried after half an hour, a delivered one is not repeated for six.
 */
const COOLDOWN_MS = { failed: 30 * 60_000, delivered: 6 * 60 * 60_000 };

/** Whether an alert function would answer `recent` for a new attempt right now. */
function insideCooldown(status, at) {
  if (!status || !at) return false;
  const cooldown = COOLDOWN_MS[status === "failed" ? "failed" : "delivered"];
  return Date.now() - new Date(at).getTime() < cooldown;
}

/** How long ago a cooldown's last attempt was, in whole minutes. */
const minutesAgo = (at) => Math.round((Date.now() - new Date(at).getTime()) / 60_000);

const { values } = parseArgs({
  options: {
    url: { type: "string" },
    timeout: { type: "string", default: "60" },
    help: { type: "boolean", short: "h", default: false },
  },
});

if (values.help) {
  console.log(
    [
      "Usage: node scripts/deploy-alert-drill.mjs [--url <connection string>] [--timeout <seconds>]",
      "",
      "  --url      connection string; otherwise read from the environment",
      "  --timeout  how long to wait for each webhook answer, in seconds (default 60)",
      "",
      "Posts one real report to /client-errors and requires its counter, then sends one",
      "synthetic `behind` verdict through public.alert_deploy_health() and one",
      "synthetic client-error jump through public.alert_client_errors(), fails unless the",
      "webhook answers 2xx to both, then deletes the alerts, the probe, the synthetic counter",
      "and the pg_net responses in one statement. Both messages start with `[drill] `, so a",
      "drill can never be read as an incident. Needs a database connection: the alert",
      "functions are not callable through PostgREST.",
    ].join("\n"),
  );
  process.exit(0);
}

const timeoutSeconds = Number(values.timeout);
if (!Number.isFinite(timeoutSeconds) || timeoutSeconds <= 0 || timeoutSeconds > 600) {
  console.error("✗ --timeout must be between 1 and 600 seconds.");
  process.exit(1);
}

/**
 * Only the password has to be stored: the project ref and the pooler host are not secrets,
 * and the full URI from the dashboard is long enough that pasting it into a secret goes
 * wrong. Supabase requires TLS and its direct host is IPv6-only, so the assembled URI uses
 * the transaction pooler on 6543.
 */
function poolerUrlFromPassword() {
  const password = process.env.SUPABASE_DB_PASSWORD;
  if (!password) return undefined;
  const ref = process.env.SUPABASE_PROJECT_REF || "pahlmmtskmlrhcuevdyc";
  const user = process.env.SUPABASE_DB_USER || `postgres.${ref}`;
  const host = process.env.SUPABASE_POOLER_HOST || "aws-1-us-east-1.pooler.supabase.com";
  const port = process.env.SUPABASE_POOLER_PORT || "6543";
  // encodeURIComponent leaves !'()* unescaped; PostgreSQL userinfo needs them escaped.
  const encoded = encodeURIComponent(password).replace(
    /[!'()*]/g,
    (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `postgresql://${user}:${encoded}@${host}:${port}/postgres`;
}

const databaseUrl =
  values.url ??
  process.env.SUPABASE_DB_URL ??
  poolerUrlFromPassword() ??
  process.env.LOVABLE_DB_MIGRATION_URL ??
  process.env.POSTGRES_URL ??
  process.env.DATABASE_URL ??
  "";

if (!databaseUrl) {
  console.error(
    [
      "✗ no database connection: set SUPABASE_DB_URL or SUPABASE_DB_PASSWORD.",
      "",
      "The drill calls public.alert_deploy_health(), which is revoked from the API roles,",
      "so it needs a direct connection rather than the publishable key:",
      "",
      "  SUPABASE_DB_PASSWORD='...' bun run drill:deploy-alert   # assembles the pooler URI",
      "  SUPABASE_DB_URL='postgresql://...' bun run drill:deploy-alert",
    ].join("\n"),
  );
  process.exit(1);
}

const sql = postgres(databaseUrl, {
  max: 1,
  connect_timeout: 15,
  // Supabase requires TLS; a local override opts out with ?sslmode=disable.
  ssl: /sslmode=disable/.test(databaseUrl) ? false : "require",
  prepare: false,
  onnotice: () => {},
});

const redact = (text) => String(text).split(databaseUrl).join("<database url>");

/**
 * A drill cut short must not leave its synthetic probe for the alert job, so an interrupt is
 * turned into a failure of the flow instead of a process kill: the wait wakes immediately, the
 * cleanup in `finally` runs, and then the drill exits with the signal's conventional code.
 */
const SIGNAL_EXIT = { SIGINT: 130, SIGTERM: 143 };
let interruptedBy = null;
let wakeFromWait = null;
/** Aborts an in-flight beacon POST, so an interrupt cannot leave a report landing later. */
let abortBeacon = null;

class InterruptedError extends Error {
  constructor(signal) {
    super(`interrupted by ${signal}`);
    this.name = "InterruptedError";
  }
}

const sleep = (ms) =>
  new Promise((resolve) => {
    let timer;
    const done = () => {
      clearTimeout(timer);
      if (wakeFromWait === done) wakeFromWait = null;
      resolve();
    };
    timer = setTimeout(done, ms);
    wakeFromWait = done;
  });

function onSignal(signal) {
  if (interruptedBy) {
    // Cleanup could not finish (usually the database stopped answering); do not keep the
    // terminal hostage, and name the rows that will be swept by the next run.
    console.error(
      `✗ second ${signal}: leaving the drill rows in place — the next run removes them ` +
        "before it reads the alert history.",
    );
    process.exit(SIGNAL_EXIT[signal] ?? 1);
  }
  interruptedBy = signal;
  console.log(
    `! ${signal}: stopping the drill and removing its counter, probe, alerts and pg_net rows…`,
  );
  wakeFromWait?.();
  abortBeacon?.();
}

for (const signal of Object.keys(SIGNAL_EXIT)) process.on(signal, onSignal);

/** Leave for the cleanup in `finally` as soon as a signal has been seen. */
function stopped() {
  if (interruptedBy) throw new InterruptedError(interruptedBy);
}

/**
 * Prove the ingestion half: one report through the real `/client-errors` handler, then the
 * counter it wrote. A 204 is not evidence — the handler returns it even when the write
 * failed, because a beacon must never make the page wait — so the row is the assertion.
 */
async function proveBeaconIntake() {
  stopped();
  const controller = new AbortController();
  abortBeacon = () => controller.abort();
  // Set before the request: the report may land even if the drill is interrupted here.
  beaconAttempted = true;

  let response;
  try {
    response = await fetch(`${SITE}${BEACON_PATH}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ kind: CLIENT_KIND, route: CLIENT_ROUTE }),
      signal: controller.signal,
    });
  } catch (error) {
    // An interrupt aborts the request; anything else is a real failure to report.
    stopped();
    throw error;
  } finally {
    abortBeacon = null;
  }
  await response.body?.cancel().catch(() => {});
  stopped();

  if (!response.ok) {
    console.error(
      `✗ ${BEACON_PATH} answered ${response.status} to a report it normally accepts; the ingestion half of the beacon is broken.`,
    );
    process.exitCode = 1;
    return false;
  }

  const [row] = await sql`
    select coalesce(sum(reports), 0)::int as reports
    from public.client_error_events
    where route = ${CLIENT_ROUTE}
      and bucket >= date_trunc('minute', now()) - interval '1 minute'
  `;
  const reports = Number(row?.reports ?? 0);
  if (reports < 1) {
    console.error(
      [
        `✗ ${BEACON_PATH} answered ${response.status} but no counter for ${CLIENT_ROUTE} was written, so the report never reached record_client_error.`,
        "  The function refuses a new counter once four were opened in the same minute; rerun a minute later, and if it repeats check the deployment log for [client-errors].",
      ].join("\n"),
    );
    process.exitCode = 1;
    return false;
  }

  console.log(
    `✓ ${BEACON_PATH} accepted one report (HTTP ${response.status}) and it reached client_error_events: ${reports} on ${CLIENT_ROUTE}`,
  );
  return true;
}

/** Delete any drill rows, including ones an interrupted earlier run left behind. */
async function removeDrillRows(probeId, alertId, clientAlertId) {
  const [counts] = await sql`
    with deploy_alert as (
      delete from public.deploy_health_alerts
      where id = ${alertId}
         or detail like ${ALERT_MARKER}
         or detail like ${PROBE_MARKER}
      returning request_id
    ), client_alert as (
      delete from public.client_error_alerts
      where id = ${clientAlertId} or detail like ${CLIENT_ALERT_MARKER}
      returning request_id
    ), drill_net as (
      delete from net._http_response
      where id in (
        select request_id from deploy_alert where request_id is not null
        union
        select request_id from client_alert where request_id is not null
      )
      returning id
    ), drill_probe as (
      delete from public.deploy_health_probes
      where id = ${probeId} or detail like ${PROBE_MARKER}
      returning id
    ), drill_events as (
      delete from public.client_error_events where route = ${CLIENT_ROUTE} returning kind
    )
    select
      (select count(*)::int from drill_probe) as probes,
      (select count(*)::int from deploy_alert) as alerts,
      (select count(*)::int from client_alert) as client_alerts,
      (select count(*)::int from drill_net) as responses,
      (select count(*)::int from drill_events) as events
  `;
  return counts;
}

/** The deploy alert row and pg_net's answer to its request. */
async function readDeployAnswer(id) {
  const [row] = await sql`
    select
      a.status,
      a.http_status,
      r.status_code,
      to_jsonb(r) ->> 'timed_out' as timed_out,
      to_jsonb(r) ->> 'error_msg' as error_msg
    from public.deploy_health_alerts a
    left join net._http_response r on r.id = a.request_id
    where a.id = ${id}
  `;
  return row;
}

/** The client-error alert row and pg_net's answer to its request. */
async function readClientAnswer(id) {
  const [row] = await sql`
    select
      a.status,
      a.http_status,
      r.status_code,
      to_jsonb(r) ->> 'timed_out' as timed_out,
      to_jsonb(r) ->> 'error_msg' as error_msg
    from public.client_error_alerts a
    left join net._http_response r on r.id = a.request_id
    where a.id = ${id}
  `;
  return row;
}

/** Wait for pg_net to record an answer to one alert's request. */
async function waitForAnswer(deadline, read) {
  for (;;) {
    // Checked here as well as after the call: an interrupt wakes the sleep below, and the
    // cleanup must not wait for pg_net's answer or the whole timeout to start.
    stopped();
    const row = await read();
    // The alert job may settle the row and delete the response first; either source counts.
    const code = row?.http_status ?? row?.status_code ?? null;
    if (!row || row.status !== "queued" || code !== null) return { ...row, code };
    if (Date.now() >= deadline) return { ...row, code };
    await sleep(2000);
  }
}

/**
 * Settle one queued alert the way its cron job would, then judge pg_net's answer. Both legs
 * post to the same URL, so they fail in the same ways and are judged the same way.
 */
async function settleAndJudge(leg, answer, settle) {
  const code = answer?.code ?? null;

  if (answer?.status === "queued" && code !== null) {
    // Settle it the way the cron job would, so the assertion reads a final row.
    await settle(code);
  }

  if (code === null) {
    console.error(
      [
        `✗ pg_net recorded no answer to the ${leg} message within ${timeoutSeconds} s; the webhook did not reply.`,
        answer?.timed_out === "true"
          ? "  pg_net timed out on the request: the URL is reachable but slow."
          : answer?.error_msg
            ? `  pg_net error: ${answer.error_msg}`
            : "  Check the URL and that the endpoint is up.",
      ].join("\n"),
    );
    process.exitCode = 1;
    return false;
  }

  if (!(code >= 200 && code < 300)) {
    console.error(
      `✗ the webhook rejected the ${leg} message with HTTP ${code}; check deploy_alert_webhook_url.`,
    );
    process.exitCode = 1;
    return false;
  }

  const note = code === 200 ? "" : " (Discord answers 204 for a delivered message)";
  console.log(`✓ the webhook accepted the ${leg} message: HTTP ${code}${note}`);
  return true;
}

/** Remove the drill rows and confirm the real probe is the one the alert job will read. */
async function reportCleanup() {
  const cleaned = await removeDrillRows(probeId, alertId, clientAlertId);
  const [after] = await sql`
    select
      (select count(*)::int from public.deploy_health_probes where detail like ${PROBE_MARKER}) as probes,
      (select count(*)::int from public.deploy_health_alerts
        where detail like ${ALERT_MARKER} or detail like ${PROBE_MARKER}) as alerts,
      (select count(*)::int from public.client_error_alerts
        where detail like ${CLIENT_ALERT_MARKER}) as client_alerts,
      (select count(*)::int from public.client_error_events where route = ${CLIENT_ROUTE}) as events,
      (select status from public.deploy_health_probes
        where settled_at is not null order by fired_at desc limit 1) as latest_status
  `;
  if (after.probes || after.alerts || after.client_alerts || after.events) {
    console.error(
      `✗ cleanup left ${after.probes} drill probe(s), ${after.alerts} deploy alert(s), ` +
        `${after.client_alerts} client-error alert(s) and ${after.events} synthetic counter(s); ` +
        "delete them by hand: delete from public.deploy_health_probes where detail like 'drill:%'; " +
        "delete from public.client_error_events where route = '/__drill';",
    );
    process.exitCode = 1;
    return false;
  }
  console.log(
    `✓ cleaned up atomically: ${cleaned.probes} probe(s), ${cleaned.alerts} deploy alert(s), ` +
      `${cleaned.client_alerts} client-error alert(s), ${cleaned.responses} pg_net response(s), ` +
      `${cleaned.events} synthetic counter(s); latest real probe is ${after.latest_status}`,
  );
  // Nothing is left to protect: let the next Ctrl-C kill the process the ordinary way.
  for (const signal of Object.keys(SIGNAL_EXIT)) process.off(signal, onSignal);
  return true;
}

let probeId = null;
let alertId = null;
let clientAlertId = null;
let delivered = false;
let clientDelivered = false;
let intakeDelivered = false;
/** Set before the beacon POST, so an interrupt after it still triggers the cleanup. */
let beaconAttempted = false;
/** Set before a drill transaction, so an interrupt inside it still triggers cleanup. */
let drillAttempted = false;
let clientDrillAttempted = false;
let cleanupTried = false;
let cleanupOk = false;

try {
  // Before reading the alert history: a drill row an interrupted run left behind would
  // otherwise look like a real `behind` alert inside its cooldown and block this run.
  const leftovers = await removeDrillRows(null, null, null);
  stopped();
  if (leftovers.probes || leftovers.alerts || leftovers.client_alerts || leftovers.events) {
    console.log(
      `! removed an earlier unfinished drill: ${leftovers.probes} probe(s), ` +
        `${leftovers.alerts} deploy alert(s), ${leftovers.client_alerts} client-error alert(s), ` +
        `${leftovers.events} counter(s), ${leftovers.responses} response(s)`,
    );
  }

  const [state] = await sql`
    select
      exists (
        select 1 from vault.decrypted_secrets where name = 'deploy_alert_webhook_url'
      ) as has_webhook,
      (select kind from public.deploy_health_alerts
        where status <> 'no_channel' order by attempted_at desc limit 1) as last_kind,
      (select status from public.deploy_health_alerts
        where status <> 'no_channel' order by attempted_at desc limit 1) as last_status,
      (select attempted_at from public.deploy_health_alerts
        where status <> 'no_channel' order by attempted_at desc limit 1) as last_at,
      (select status from public.client_error_alerts
        where status <> 'no_channel' order by attempted_at desc limit 1) as client_status,
      (select attempted_at from public.client_error_alerts
        where status <> 'no_channel' order by attempted_at desc limit 1) as client_at,
      (select status from public.deploy_health_probes
        where settled_at is not null order by fired_at desc limit 1) as real_status
  `;
  stopped();

  // Whether a page's report is ever ingested decides whether the client-error path can fire
  // at all, so it is proven even when no webhook is configured.
  intakeDelivered = await proveBeaconIntake();
  stopped();

  if (!state?.has_webhook) {
    console.error(
      [
        "✗ no webhook to drill: Vault secret deploy_alert_webhook_url is not set.",
        "  Store it with: select vault.create_secret('<webhook-url>', 'deploy_alert_webhook_url', 'Deploy health alerts');",
      ].join("\n"),
    );
    process.exitCode = 1;
  } else {
    // Each leg refuses only itself: one can be inside its cooldown while the other is free,
    // and both post to the same URL, so one command drills both.
    const deployBlocked =
      state.last_kind === "behind" && insideCooldown(state.last_status, state.last_at);
    const clientBlocked = insideCooldown(state.client_status, state.client_at);

    if (deployBlocked) {
      console.error(
        [
          `✗ a real behind alert was attempted ${minutesAgo(state.last_at)} min ago ` +
            `(${state.last_status}); alert_deploy_health() would answer "recent" and send nothing.`,
          "  That leg proves nothing inside its cooldown — rerun after it, or check the",
          "  last delivery directly:",
          "    select attempted_at, kind, status, http_status, detail from public.deploy_health_alerts order by attempted_at desc limit 5;",
        ].join("\n"),
      );
      process.exitCode = 1;
    }

    if (clientBlocked) {
      console.error(
        [
          `✗ a real client-error alert was attempted ${minutesAgo(state.client_at)} min ago ` +
            `(${state.client_status}); alert_client_errors() would answer "recent" and send nothing.`,
          "  That leg proves nothing inside its cooldown — rerun after it, or check the",
          "  last delivery directly:",
          "    select attempted_at, status, http_status, detail from public.client_error_alerts order by attempted_at desc limit 5;",
        ].join("\n"),
      );
      process.exitCode = 1;
    }

    if (!deployBlocked) {
      // From here on the rows may exist, so every exit path — including an interrupt — must
      // run the cleanup, even if the transaction never returned their ids.
      drillAttempted = true;
      stopped();
      // One transaction: the synthetic probe is invisible to the alert job until the call
      // that reads it has run, so the verdict cannot come from a real probe instead.
      const drill = await sql.begin(async (tx) => {
        const [probe] = await tx`
          insert into public.deploy_health_probes
            (fired_at, settled_at, status, production_http, github_http,
             deployed_commit, main_commit, main_committed_at, detail)
          values (
            now(), now(), 'behind', 200, 200,
            'aaaaaaa', 'bbbbbbb',
            now() - make_interval(mins => ${BEHIND_GRACE_MINUTES + 15}),
            ${PROBE_NOTE}
          )
          returning id
        `;
        const [call] = await tx`select public.alert_deploy_health() as kind`;
        const [alert] = await tx`
          select id, request_id, status, detail
          from public.deploy_health_alerts
          where detail like ${ALERT_MARKER} and request_id is not null
          order by id desc
          limit 1
        `;
        return { probeId: probe?.id ?? null, kind: call?.kind ?? null, alert: alert ?? null };
      });

      probeId = drill.probeId;
      alertId = drill.alert?.id ?? null;
      stopped();

      console.log(`✓ synthetic probe ${probeId}: behind, main's merge is 60 minutes old (${SITE})`);

      if (drill.kind !== "behind") {
        console.error(
          [
            `✗ alert_deploy_health() answered "${drill.kind}", not "behind".`,
            drill.kind === "recent"
              ? "  An alert of the same kind was sent inside its cooldown; rerun after it."
              : drill.kind === "no_channel"
                ? "  The webhook secret exists but the function saw no channel; check deploy_alert_webhook_url."
                : "  Another probe may have landed first; rerun, and if it repeats check deploy_health_alert_kind().",
          ].join("\n"),
        );
        process.exitCode = 1;
      } else if (!drill.alert?.request_id) {
        console.error(
          "✗ alert_deploy_health() reported a behind alert but queued no pg_net request; check the function and pg_net.",
        );
        process.exitCode = 1;
      } else if (!String(drill.alert.detail ?? "").startsWith(DRILL_PREFIX)) {
        // The message is already on its way; the drill still reports the regression loudly,
        // because a drill that reads like an outage is the failure this marker prevents.
        console.error(
          `✗ the drill's deploy message does not start with "${DRILL_PREFIX}", so it would read as a real incident: ${drill.alert.detail}`,
        );
        process.exitCode = 1;
      } else {
        console.log(
          `✓ alert_deploy_health() queued a behind alert as pg_net request ${drill.alert.request_id}`,
        );

        const answer = await waitForAnswer(Date.now() + timeoutSeconds * 1000, () =>
          readDeployAnswer(alertId),
        );
        stopped();
        delivered = await settleAndJudge(
          "deploy",
          answer,
          (code) => sql`
          update public.deploy_health_alerts
          set http_status = ${code},
              status = case when ${code}::int between 200 and 299 then 'sent' else 'failed' end
          where id = ${alertId} and status = 'queued'
        `,
        );
        if (delivered) console.log(`  message: ${drill.alert.detail}`);
      }
    }

    if (!clientBlocked) {
      clientDrillAttempted = true;
      stopped();
      // Same one-transaction shape as the deploy leg: the synthetic counter and the call that
      // reads it commit together, so `client-error-alert` cannot see the spike on its own and
      // post a second, unexplained message.
      //
      // `tykhe.drill` is transaction-local, so `client_error_alert_kind()` counts the rows on
      // `/__drill` for this call only: a leftover counter can never make a real cors run see
      // a jump, and this run still proves the real path end to end.
      const client = await sql.begin(async (tx) => {
        await tx`select set_config('tykhe.drill', 'on', true)`;
        const [synthetic] = await tx`
          insert into public.client_error_events as e (bucket, kind, route, reports)
          values (
            date_trunc('minute', now()),
            ${CLIENT_KIND},
            ${CLIENT_ROUTE},
            -- Ten reports in the window is the floor of the jump rule; three times the hour
            -- before it is the other half, so the counter is sized from that baseline.
            least(500, greatest(10, 3 * ceil(coalesce((
              select sum(reports) / 4.0
              from public.client_error_events
              where bucket >= date_trunc('minute', now()) - interval '75 minutes'
                and bucket < date_trunc('minute', now()) - interval '15 minutes'
            ), 0))::integer + 1))
          )
          on conflict (bucket, kind, route) do update set reports = excluded.reports
          returning reports
        `;
        const [call] = await tx`select public.alert_client_errors() as kind`;
        const [alert] = await tx`
          select id, request_id, status, detail
          from public.client_error_alerts
          where detail like ${CLIENT_ALERT_MARKER} and request_id is not null
          order by id desc
          limit 1
        `;
        return {
          reports: synthetic?.reports ?? null,
          kind: call?.kind ?? null,
          alert: alert ?? null,
        };
      });

      clientAlertId = client.alert?.id ?? null;
      stopped();

      console.log(
        `✓ synthetic client-error spike: ${client.reports} reports on ${CLIENT_ROUTE} in one minute`,
      );

      if (client.kind !== "sent") {
        console.error(
          [
            `✗ alert_client_errors() answered "${client.kind}", not "sent".`,
            client.kind === "recent"
              ? "  A client-error alert was sent inside its cooldown; rerun after it."
              : client.kind === "no_channel"
                ? "  The webhook secret exists but the function saw no channel; check deploy_alert_webhook_url."
                : "  The synthetic counter could not clear the jump rule: the real rate is high enough that one counter cannot stand out, which usually means the alert is already firing — check public.client_error_alerts.",
          ].join("\n"),
        );
        process.exitCode = 1;
      } else if (!client.alert?.request_id) {
        console.error(
          "✗ alert_client_errors() reported a send but queued no pg_net request; check the function and pg_net.",
        );
        process.exitCode = 1;
      } else if (!String(client.alert.detail ?? "").startsWith(DRILL_PREFIX)) {
        console.error(
          `✗ the drill's client-error message does not start with "${DRILL_PREFIX}", so it would read as a real incident: ${client.alert.detail}`,
        );
        process.exitCode = 1;
      } else {
        console.log(
          `✓ alert_client_errors() queued a client-error alert as pg_net request ${client.alert.request_id}`,
        );

        const answer = await waitForAnswer(Date.now() + timeoutSeconds * 1000, () =>
          readClientAnswer(clientAlertId),
        );
        stopped();
        clientDelivered = await settleAndJudge(
          "client-error",
          answer,
          (code) => sql`
          update public.client_error_alerts
          set http_status = ${code},
              status = case when ${code}::int between 200 and 299 then 'sent' else 'failed' end
          where id = ${clientAlertId} and status = 'queued'
        `,
        );
        if (clientDelivered) console.log(`  message: ${client.alert.detail}`);
      }
    }

    if (state.real_status && state.real_status !== "in_sync") {
      console.warn(
        `! the newest real probe is "${state.real_status}": the drill touches its own rows ` +
          "only, so the alert job may report the real verdict after cleanup.",
      );
    }
  }
} catch (error) {
  // The signal handler has already said what happened; cleanup reports its own outcome.
  if (!(error instanceof InterruptedError)) {
    console.error(`✗ drill failed: ${redact(error?.message ?? error)}`);
  }
  process.exitCode = 1;
} finally {
  try {
    // Nothing was created when the drill stopped before its transaction, so there is
    // nothing to remove and no second connection error to report.
    if (
      beaconAttempted ||
      drillAttempted ||
      clientDrillAttempted ||
      probeId !== null ||
      alertId !== null ||
      clientAlertId !== null
    ) {
      cleanupTried = true;
      cleanupOk = await reportCleanup();
    }
  } catch (error) {
    console.error(
      `✗ cleanup failed: ${redact(error?.message ?? error)} — delete the drill rows before the next alert job: ` +
        "delete from public.deploy_health_probes where detail like 'drill:%';",
    );
    process.exitCode = 1;
  } finally {
    await sql.end({ timeout: 5 });
  }
}

if (interruptedBy) {
  // 130 or 143, as a shell expects from a process that stopped on a signal.
  process.exitCode = SIGNAL_EXIT[interruptedBy] ?? 1;
  console.error(
    !cleanupTried
      ? `✗ drill interrupted by ${interruptedBy} before it created any drill row, so the ` +
          "alert jobs have nothing of the drill's to report."
      : cleanupOk
        ? `✗ drill interrupted by ${interruptedBy} before it proved delivery. Its counter, probe, ` +
          "alerts and pg_net rows are deleted, so neither the alert jobs nor the client-error " +
          "rate will report the drill."
        : `✗ drill interrupted by ${interruptedBy} and the cleanup above did not finish: remove ` +
          `its rows by hand before the next alert job runs (drill rows are marked \`${DRILL_PREFIX.trim()}\`).`,
  );
} else if (process.exitCode === 1) {
  console.error(
    "The drill did not prove every path. The paths themselves are unchanged: page -> " +
      "/client-errors -> record_client_error, probe -> deploy-health-alert -> " +
      "alert_deploy_health() -> pg_net, and client errors -> client-error-alert -> " +
      "alert_client_errors() -> pg_net, the last two to deploy_alert_webhook_url.",
  );
} else if (intakeDelivered && delivered && clientDelivered) {
  console.log(
    "✓ drill complete: a client-error report is ingested, a behind verdict and a " +
      "client-error jump both reach the webhook, and the rows are gone.",
  );
}
