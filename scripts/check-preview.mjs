#!/usr/bin/env node
/**
 * Read a Vercel preview deployment without a browser.
 *
 * Preview deployments on this project sit behind Vercel Authentication, so every
 * path answers 302 to vercel.com/sso-api until a Protection Bypass for Automation
 * secret is sent. With VERCEL_AUTOMATION_BYPASS_SECRET set, this prints the status
 * and content type of the routes an installed app depends on, and fails unless
 * /version.json names the commit that was meant to deploy. A 503 from /health.json is
 * this deployment saying its shared database is unreachable: that is still the route
 * answering, so it passes with the reason on the line instead of reading as a broken
 * preview. Any other unexpected status is a failure.
 *
 *   bun run check:preview <host>
 *   bun run check:preview <host> --expect <sha>
 */
import { execFileSync } from "node:child_process";
import { parseArgs } from "node:util";

// Local values live in .env.local (untracked); .env is kept for older checkouts.
// The bypass secret itself is a project secret, never a committed value.
for (const file of [".env.local", ".env"]) {
  try {
    process.loadEnvFile?.(file);
  } catch {
    // A missing file is fine; the secret is read from the environment below.
  }
}

/** `statuses` lists the answers that still prove the route served; the default is 200. */
const ROUTES = [
  { path: "/health.json", type: /json/, statuses: [200, 503] },
  { path: "/", type: /text\/html/ },
  { path: "/sw.js", type: /javascript/ },
];

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    expect: { type: "string" },
    help: { type: "boolean", short: "h", default: false },
  },
});

if (values.help || !positionals.length) {
  console.log(`Usage: bun run check:preview <host> [--expect <sha>]

Reads a preview deployment, sending VERCEL_AUTOMATION_BYPASS_SECRET when it is set
so a deployment behind Vercel Authentication can be checked. The host is the one in
the pull request's "Vercel Preview Comments" check run; --expect defaults to HEAD.`);
  process.exit(values.help ? 0 : 1);
}

const failures = [];
const pass = (message) => console.log(`✓ ${message}`);
const fail = (message) => {
  failures.push(message);
  console.log(`✗ ${message}`);
};

const raw = positionals[0].trim();
let origin;
try {
  origin = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`).origin;
} catch {
  fail(`${raw} is not a host or URL`);
  console.error("1 check(s) failed.");
  process.exit(1);
}

const bypass = (process.env["VERCEL_AUTOMATION_BYPASS_SECRET"] ?? "").trim();
if (!bypass) {
  console.log("• no VERCEL_AUTOMATION_BYPASS_SECRET set: only an unprotected preview can be read");
}

/** A protected deployment answers 3xx; say which of the two causes it is. */
function protectionHint(response) {
  const location = response.headers.get("location") ?? "";
  if (response.status >= 300 && response.status < 400 && /sso-api|vercel\.com/i.test(location)) {
    return bypass
      ? " (the bypass secret was rejected — check it in Vercel → Settings → Deployment Protection)"
      : " (set VERCEL_AUTOMATION_BYPASS_SECRET to read a protected preview)";
  }
  return "";
}

/** Redirects are not followed: the SSO page would answer 200 and look like the app. */
async function request(pathname) {
  const headers = { "cache-control": "no-cache" };
  if (bypass) headers["x-vercel-protection-bypass"] = bypass;
  return fetch(`${origin}${pathname}`, { headers, redirect: "manual" });
}

const contentType = (response) =>
  (response.headers.get("content-type") ?? "").split(";")[0].trim() || "(no content-type)";

let expected = values.expect?.trim();
if (!expected) {
  try {
    expected = execFileSync("git", ["rev-parse", "HEAD"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    fail("could not read local HEAD; pass --expect <sha>");
  }
}

console.log(`Checking ${origin}`);
console.log(`Expected commit: ${expected ?? "(not checked)"}\n`);

const short = (sha) => sha.slice(0, 7);

/** A full commit, or an abbreviation of seven characters or more on either side. */
const commitMatches = (deployed, wanted) => {
  const d = deployed.toLowerCase();
  const w = wanted.toLowerCase();
  const [abbreviated, full] = d.length <= w.length ? [d, w] : [w, d];
  return abbreviated.length >= 7 ? full.startsWith(abbreviated) : d === w;
};

for (const route of ROUTES) {
  try {
    const response = await request(route.path);
    const type = contentType(response);
    const hint = protectionHint(response);
    // A 503 only counts when the body names the database as unreachable: that is the
    // readiness answer this deployment gives, not an unexplained failure of the route.
    let note = "";
    let databaseDown = false;
    if (response.status === 503) {
      const report = await response.json().catch(() => null);
      databaseDown = report?.database?.reachable === false;
      note = databaseDown
        ? "  (reports its database unreachable, which is this route's own answer)"
        : "  (503 without naming an unreachable database)";
    }
    const expected = (route.statuses ?? [200]).includes(response.status);
    const ok = expected && (response.status !== 503 || databaseDown) && route.type.test(type);
    if (ok) {
      pass(`${route.path}  ${response.status}  ${type}${note}`);
    } else {
      fail(`${route.path}  ${response.status}  ${type}${note}${hint}`);
    }
    await response.body?.cancel().catch(() => {});
  } catch (error) {
    fail(`${route.path}  ${error.message}`);
  }
}

try {
  const response = await request("/version.json");
  const type = contentType(response);
  if (response.status !== 200) {
    fail(`/version.json  ${response.status}  ${type}${protectionHint(response)}`);
  } else {
    const payload = JSON.parse(await response.text());
    const commit = typeof payload?.commit === "string" ? payload.commit : "";
    if (!commit) {
      fail(`/version.json  200  ${type}  (no commit field)`);
    } else if (!expected) {
      fail(`/version.json  200  ${type}  commit ${short(commit)} (nothing to compare it with)`);
    } else if (!commitMatches(commit, expected)) {
      fail(
        `/version.json  200  ${type}  commit ${short(commit)}, expected ${short(expected)} — this is not the build you meant to check`,
      );
    } else {
      pass(
        `/version.json  ${response.status}  ${type}  commit ${short(commit)} matches ${short(expected)}`,
      );
    }
  }
} catch (error) {
  fail(`/version.json  ${error.message}`);
}

if (failures.length) {
  console.error(`\n${failures.length} check(s) failed.`);
  process.exit(1);
}
console.log("\nThe preview serves the expected build.");
