#!/usr/bin/env node
/**
 * Drills the deploy-alert webhook end to end, so "does a bad verdict still reach me?" has an
 * answer in one command after the webhook or its Vault secret changes.
 *
 *   bun run drill:deploy-alert
 *   SUPABASE_DB_PASSWORD='...' bun run drill:deploy-alert
 *   node scripts/deploy-alert-drill.mjs --timeout 120
 *   (Ctrl-C at any point during the wait still removes the rows; see below.)
 *
 * What it does, in the order the pipeline does it:
 *
 *   1. inserts one synthetic settled probe with status `behind`, a main merge an hour old and
 *      two made-up commits — the same row shape `deploy-health-probe-settle` writes;
 *   2. calls `public.alert_deploy_health()` itself, the function pg_cron job
 *      `deploy-health-alert` runs, so the real verdict, cooldown, channel detection, message
 *      body and pg_net POST are all exercised;
 *   3. waits for pg_net's answer and fails unless the webhook accepted the message (2xx: 200
 *      on Slack, ntfy and Google Chat, 204 on Discord);
 *   4. removes the probe, the alert and the pg_net response in a single statement, so the
 *      alert job can never see the drill probe without the drill alert or report a recovery
 *      the drill caused.
 *
 * The drill row is marked `drill:` in its detail, and a later run removes any drill row an
 * interrupted earlier run left behind — a synthetic `behind` probe would otherwise sit at the
 * top of `deploy_health_probes` and be alerted on for real.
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
/** How the alert row this drill created is recognised; the message starts with the kind. */
const ALERT_MARKER = "[deploy-health] behind: drill:%";
/** The grace `deploy_health_alert_kind()` gives a merge before `behind` is an outage. */
const BEHIND_GRACE_MINUTES = 45;
const SITE = "https://kryla-dobra-vnutrishnoho-svitu.vercel.app";

/** The cooldown `alert_deploy_health()` applies to a repeat of the same kind. */
const COOLDOWN_MS = { failed: 30 * 60_000, delivered: 6 * 60 * 60_000 };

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
      "  --timeout  how long to wait for the webhook's answer, in seconds (default 60)",
      "",
      "Sends one synthetic `behind` verdict through public.alert_deploy_health(), fails unless",
      "the webhook answers 2xx, then deletes the probe, the alert and the pg_net response in",
      "one statement. Needs a database connection: the alert functions are not callable",
      "through PostgREST.",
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
  console.log(`! ${signal}: stopping the drill and removing its probe, alert and pg_net row…`);
  wakeFromWait?.();
}

for (const signal of Object.keys(SIGNAL_EXIT)) process.on(signal, onSignal);

/** Leave for the cleanup in `finally` as soon as a signal has been seen. */
function stopped() {
  if (interruptedBy) throw new InterruptedError(interruptedBy);
}

/** Delete any drill rows, including ones an interrupted earlier run left behind. */
async function removeDrillRows(probeId, alertId) {
  const [counts] = await sql`
    with drill_alert as (
      delete from public.deploy_health_alerts
      where id = ${alertId}
         or detail like ${ALERT_MARKER}
         or detail like ${PROBE_MARKER}
      returning request_id
    ), drill_net as (
      delete from net._http_response
      where id in (select request_id from drill_alert where request_id is not null)
      returning id
    ), drill_probe as (
      delete from public.deploy_health_probes
      where id = ${probeId} or detail like ${PROBE_MARKER}
      returning id
    )
    select
      (select count(*)::int from drill_probe) as probes,
      (select count(*)::int from drill_alert) as alerts,
      (select count(*)::int from drill_net) as responses
  `;
  return counts;
}

/** Wait for pg_net to record an answer to the drill's request. */
async function waitForAnswer(alertId, deadline) {
  for (;;) {
    // Checked here as well as after the call: an interrupt wakes the sleep below, and the
    // cleanup must not wait for pg_net's answer or the whole timeout to start.
    stopped();
    const [row] = await sql`
      select
        a.status,
        a.http_status,
        r.status_code,
        to_jsonb(r) ->> 'timed_out' as timed_out,
        to_jsonb(r) ->> 'error_msg' as error_msg
      from public.deploy_health_alerts a
      left join net._http_response r on r.id = a.request_id
      where a.id = ${alertId}
    `;
    // The alert job may settle the row and delete the response first; either source counts.
    const code = row?.http_status ?? row?.status_code ?? null;
    if (!row || row.status !== "queued" || code !== null) return { ...row, code };
    if (Date.now() >= deadline) return { ...row, code };
    await sleep(2000);
  }
}

/** Remove the drill rows and confirm the real probe is the one the alert job will read. */
async function reportCleanup() {
  const cleaned = await removeDrillRows(probeId, alertId);
  const [after] = await sql`
    select
      (select count(*)::int from public.deploy_health_probes where detail like ${PROBE_MARKER}) as probes,
      (select count(*)::int from public.deploy_health_alerts
        where detail like ${ALERT_MARKER} or detail like ${PROBE_MARKER}) as alerts,
      (select status from public.deploy_health_probes
        where settled_at is not null order by fired_at desc limit 1) as latest_status
  `;
  if (after.probes || after.alerts) {
    console.error(
      `✗ cleanup left ${after.probes} drill probe(s) and ${after.alerts} drill alert(s); ` +
        `delete them by hand: delete from public.deploy_health_probes where detail like 'drill:%';`,
    );
    process.exitCode = 1;
    return false;
  }
  console.log(
    `✓ cleaned up atomically: ${cleaned.probes} probe(s), ${cleaned.alerts} alert(s), ` +
      `${cleaned.responses} pg_net response(s); latest real probe is ${after.latest_status}`,
  );
  // Nothing is left to protect: let the next Ctrl-C kill the process the ordinary way.
  for (const signal of Object.keys(SIGNAL_EXIT)) process.off(signal, onSignal);
  return true;
}

let probeId = null;
let alertId = null;
let delivered = false;
/** Set before the drill's transaction, so an interrupt inside it still triggers cleanup. */
let drillAttempted = false;
let cleanupTried = false;
let cleanupOk = false;

try {
  // Before reading the alert history: a drill row an interrupted run left behind would
  // otherwise look like a real `behind` alert inside its cooldown and block this run.
  const leftovers = await removeDrillRows(null, null);
  stopped();
  if (leftovers.probes || leftovers.alerts || leftovers.responses) {
    console.log(
      `! removed an earlier unfinished drill: ${leftovers.probes} probe(s), ` +
        `${leftovers.alerts} alert(s), ${leftovers.responses} response(s)`,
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
      (select status from public.deploy_health_probes
        where settled_at is not null order by fired_at desc limit 1) as real_status
  `;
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
    if (state.last_kind === "behind" && state.last_at) {
      const cooldown = COOLDOWN_MS[state.last_status === "failed" ? "failed" : "delivered"];
      const age = Date.now() - new Date(state.last_at).getTime();
      if (age < cooldown) {
        console.error(
          [
            `✗ a real behind alert was attempted ${Math.round(age / 60_000)} min ago ` +
              `(${state.last_status}); alert_deploy_health() would answer "recent" and send nothing.`,
            "  The drill proves nothing inside that cooldown — rerun after it, or check the",
            "  last delivery directly:",
            "    select attempted_at, kind, status, http_status, detail from public.deploy_health_alerts order by attempted_at desc limit 5;",
          ].join("\n"),
        );
        process.exitCode = 1;
      }
    }

    if (process.exitCode !== 1) {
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
      } else {
        console.log(
          `✓ alert_deploy_health() queued a behind alert as pg_net request ${drill.alert.request_id}`,
        );

        const answer = await waitForAnswer(alertId, Date.now() + timeoutSeconds * 1000);
        stopped();
        const code = answer?.code ?? null;

        if (answer?.status === "queued" && code !== null) {
          // Settle it the way the alert job would, so the assertion reads a final row.
          await sql`
            update public.deploy_health_alerts
            set http_status = ${code},
                status = case when ${code}::int between 200 and 299 then 'sent' else 'failed' end
            where id = ${alertId} and status = 'queued'
          `;
        }

        if (code === null) {
          console.error(
            [
              `✗ pg_net recorded no answer within ${timeoutSeconds} s; the webhook did not reply.`,
              answer?.timed_out === "true"
                ? "  pg_net timed out on the request: the URL is reachable but slow."
                : answer?.error_msg
                  ? `  pg_net error: ${answer.error_msg}`
                  : "  Check the URL and that the endpoint is up.",
            ].join("\n"),
          );
          process.exitCode = 1;
        } else if (!(code >= 200 && code < 300)) {
          console.error(
            `✗ the webhook rejected the drill message with HTTP ${code}; check deploy_alert_webhook_url.`,
          );
          process.exitCode = 1;
        } else {
          delivered = true;
          const note = code === 200 ? "" : " (Discord answers 204 for a delivered message)";
          console.log(`✓ the webhook accepted the message: HTTP ${code}${note}`);
          console.log(`  message: ${drill.alert.detail}`);
        }
      }

      if (state.real_status && state.real_status !== "in_sync") {
        console.warn(
          `! the newest real probe is "${state.real_status}": the drill touches its own rows ` +
            "only, so the alert job may report the real verdict after cleanup.",
        );
      }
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
    if (drillAttempted || probeId !== null || alertId !== null) {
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
          "alert job has nothing of the drill's to report."
      : cleanupOk
        ? `✗ drill interrupted by ${interruptedBy} before it proved delivery. Its probe, alert ` +
          "and pg_net row are deleted, so the alert job will not report the drill."
        : `✗ drill interrupted by ${interruptedBy} and the cleanup above did not finish: remove ` +
          "its rows by hand before the next alert job runs.",
  );
} else if (process.exitCode === 1) {
  console.error(
    "The drill did not prove delivery. The alert path itself is unchanged: probe -> " +
      "deploy-health-alert -> alert_deploy_health() -> pg_net -> deploy_alert_webhook_url.",
  );
} else if (delivered) {
  console.log("✓ drill complete: a behind verdict reaches the webhook, and the rows are gone.");
}
