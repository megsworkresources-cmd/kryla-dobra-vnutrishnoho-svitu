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
 *   SUPABASE_DB_PASSWORD='…' bun run verify:signups
 *   SUPABASE_DB_URL='postgresql://…' bun run verify:signups
 *   node scripts/signup-watch.mjs --require
 *
 * It counts rows in `auth.users` by creation time and reads nothing else: no
 * emails, no metadata, no table contents. Without a database URL it says it is not
 * configured and passes, so an unfinished setup is not reported as an attack.
 */
import { parseArgs } from "node:util";
import postgres from "postgres";
import {
  DEFAULT_DAILY_MAX,
  DEFAULT_HOURLY_MAX,
  signupVerdict,
  threshold,
} from "./signup-watch-core.mjs";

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
    require: { type: "boolean", default: false },
    help: { type: "boolean", short: "h", default: false },
  },
});

if (values.help) {
  console.log(
    [
      "Usage: node scripts/signup-watch.mjs [--require] [--url <connection string>]",
      "",
      "  --require  fail (instead of skipping) when no database URL is configured",
      "  --url      connection string; otherwise read from the environment",
      "",
      "Thresholds: SIGNUP_HOURLY_MAX (default 20) and SIGNUP_DAILY_MAX (default 120).",
      "Reads only creation timestamps from auth.users; no addresses or metadata.",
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

if (!databaseUrl) {
  const message =
    "Sign-up watch is not configured: set SUPABASE_DB_PASSWORD (or SUPABASE_DB_URL) to count new accounts.";
  if (values.require) {
    console.error(message);
    console.error(
      "In GitHub Actions it must be a repository secret (Settings → Secrets and variables →" +
        " Actions → Secrets), not a variable, and not an environment secret: those only reach" +
        " jobs that declare that environment.",
    );
    process.exit(1);
  }
  console.log(`${message} Skipping.`);
  process.exit(0);
}

const hourlyMax = threshold(process.env.SIGNUP_HOURLY_MAX, DEFAULT_HOURLY_MAX);
const dailyMax = threshold(process.env.SIGNUP_DAILY_MAX, DEFAULT_DAILY_MAX);
const sql = postgres(databaseUrl, { max: 1, prepare: false, connect_timeout: 10, ssl: "require" });

try {
  const [row] = await sql`
    select
      count(*) filter (where created_at > now() - interval '1 hour')::int as last_hour,
      count(*) filter (where created_at > now() - interval '24 hours')::int as last_day
    from auth.users
  `;
  await sql.end();

  const lastHour = Number(row?.last_hour);
  const lastDay = Number(row?.last_day);
  console.log(
    `Sign-ups: ${lastHour} in the last hour, ${lastDay} in the last 24 hours (limits ${hourlyMax} / ${dailyMax}).`,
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
  await sql.end().catch(() => {});
  // A count that cannot be read is not evidence of an attack, but it must not pass
  // silently either: the workflow treats a failure as needing a look.
  console.error(`Sign-up watch could not read the counts: ${error.message}`);
  process.exit(1);
}
