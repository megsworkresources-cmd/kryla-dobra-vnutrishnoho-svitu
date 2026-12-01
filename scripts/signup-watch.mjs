#!/usr/bin/env node
/**
 * Watches caregiver account creation, so a sign-up wave is noticed while it is
 * happening instead of after the shared AI ceiling has been spent.
 *
 * Sign-ups go straight from the browser to Supabase Auth, so the app never sees
 * them and cannot rate-limit them itself; the controls that stop a wave at the door
 * live in the Supabase dashboard (CAPTCHA, sign-up rate limits, email confirmation,
 * or closed sign-ups). What is left for the app is to notice the wave, which is
 * what this check does.
 *
 *   node scripts/signup-watch.mjs                         # public read, no password
 *   SUPABASE_DB_PASSWORD='…' bun run verify:signups       # direct connection
 *   SUPABASE_DB_URL='postgresql://…' bun run verify:signups
 *
 * Without a connection string it calls the read-only definer function
 * `public.signup_counts()` with the publishable key from `.env.production` (migration
 * 20261201170000). That function counts creation timestamps in `auth.users` and returns
 * two numbers: no addresses, no metadata, no rows. A connection string still takes
 * precedence when one is set.
 */
import { parseArgs } from "node:util";
import postgres from "postgres";
import {
  DEFAULT_DAILY_MAX,
  DEFAULT_HOURLY_MAX,
  signupVerdict,
  threshold,
} from "./signup-watch-core.mjs";
import { callPublicRpc, hasPublicConfig } from "./public-view.mjs";

// Local values live in .env.local (untracked); .env is kept for older checkouts.
for (const file of [".env.local", ".env"]) {
  try {
    process.loadEnvFile?.(file);
  } catch {
    // A missing file is fine; the check reports that it is not configured.
  }
}

const { values } = parseArgs({
  options: {
    url: { type: "string" },
    help: { type: "boolean", short: "h", default: false },
  },
});

if (values.help) {
  console.log(
    [
      "Usage: node scripts/signup-watch.mjs [--url <connection string>]",
      "",
      "  --url      connection string; otherwise read from the environment, or fall back",
      "             to the public signup_counts() function with the publishable key",
      "",
      "Thresholds: SIGNUP_HOURLY_MAX (default 20) and SIGNUP_DAILY_MAX (default 120).",
      "Reads only creation counts; no addresses or metadata.",
    ].join("\n"),
  );
  process.exit(0);
}

/**
 * Only the password has to be stored; the project ref and pooler host are not
 * secrets. Same assembly as scripts/schema-drift.mjs, because this project's direct
 * database host is IPv6-only and CI runners are IPv4.
 */
function poolerUrlFromPassword() {
  const password = process.env.SUPABASE_DB_PASSWORD;
  if (!password) return undefined;
  const ref = process.env.SUPABASE_PROJECT_REF || "pahlmmtskmlrhcuevdyc";
  const user = process.env.SUPABASE_DB_USER || `postgres.${ref}`;
  const host = process.env.SUPABASE_POOLER_HOST || "aws-1-us-east-1.pooler.supabase.com";
  const port = process.env.SUPABASE_POOLER_PORT || "6543";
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
  process.env.DATABASE_URL;

if (!databaseUrl && !hasPublicConfig()) {
  // Not configured is not evidence of an attack, but it must not pass silently: the
  // check exists so a wave is seen, and a run that cannot look says so.
  console.error(
    "Sign-up watch could not look: no connection string and no publishable key. " +
      "Set SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY, or SUPABASE_DB_URL.",
  );
  process.exit(1);
}

const hourlyMax = threshold(process.env.SIGNUP_HOURLY_MAX, DEFAULT_HOURLY_MAX);
const dailyMax = threshold(process.env.SIGNUP_DAILY_MAX, DEFAULT_DAILY_MAX);

/** @returns {Promise<{ lastHour: number, lastDay: number }>} */
async function readCounts() {
  if (!databaseUrl) {
    const answer = await callPublicRpc("signup_counts");
    const counts = /** @type {{ last_hour?: unknown, last_day?: unknown }} */ (answer ?? {});
    return { lastHour: Number(counts.last_hour), lastDay: Number(counts.last_day) };
  }

  const sql = postgres(databaseUrl, {
    max: 1,
    prepare: false,
    connect_timeout: 10,
    ssl: /sslmode=disable/.test(databaseUrl) ? false : "require",
  });
  try {
    const [row] = await sql`
      select
        count(*) filter (where created_at > now() - interval '1 hour')::int as last_hour,
        count(*) filter (where created_at > now() - interval '24 hours')::int as last_day
      from auth.users
    `;
    return { lastHour: Number(row?.last_hour), lastDay: Number(row?.last_day) };
  } finally {
    await sql.end().catch(() => {});
  }
}

try {
  const { lastHour, lastDay } = await readCounts();
  console.log(
    `Sign-ups: ${lastHour} in the last hour, ${lastDay} in the last 24 hours (limits ${hourlyMax} / ${dailyMax}), ` +
      `read ${databaseUrl ? "over a direct connection" : "through signup_counts() with the publishable key"}.`,
  );

  const verdict = signupVerdict({ lastHour, lastDay, hourlyMax, dailyMax });
  if (verdict.ok) {
    console.log("Sign-up volume looks normal.");
    process.exit(0);
  }
  console.error(`Unusual sign-up volume: ${verdict.problems.join("; ")}.`);
  console.error(
    "Check Authentication → Users and Auth logs, then decide whether the shared AI ceiling needs raising for the day.",
  );
  process.exit(1);
} catch (error) {
  // A count that cannot be read is not evidence of an attack, but it must not pass
  // silently either: the workflow treats a failure as needing a look.
  console.error(`Sign-up watch could not read the counts: ${error.message}`);
  process.exit(1);
}
