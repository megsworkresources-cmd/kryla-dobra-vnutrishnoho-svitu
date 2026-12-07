#!/usr/bin/env node
/**
 * Post-deploy check for the production app.
 *
 * Verifies that the live page responds, that /privacy still serves every policy
 * section written in src/routes/privacy.tsx, that each page names itself canonical,
 * that /sitemap.xml still lists the public pages on the host /robots.txt advertises,
 * that /sw.js is still served fresh, carries the takeover flags and still precaches the
 * offline files, that those files themselves answer with the offline page's title and the
 * manifest's `short_name`, that /health.json
 * reports the database reachable with its required functions and names the AI mode
 * (AI off is a supported mode, not a failure), that the app, the deploy scripts and the
 * database's deploy_site_url() still name the same published origin, and that every video
 * record under src/assets/video streams with HTTP 206 and its recorded byte size. It also
 * requires /version.json to name the commit being checked (--expect, else HEAD), so a stale
 * or unexpected deployment fails instead of passing unlooked at.
 *
 * On the production URL it also probes Supabase Auth with an expired token to
 * confirm the Site URL and the signup/reset callbacks still point at this
 * deployment, and that a foreign redirect origin is rejected. The probe creates
 * no account and sends no email.
 *
 *   bun run verify:deploy
 *   node scripts/verify-deploy.mjs --expect <sha>
 *   node scripts/verify-deploy.mjs --base http://127.0.0.1:3000 --skip-commit
 */
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { checkSiteOriginAgreement } from "./site-origin.mjs";
import { siteUrl } from "./site-url.mjs";

// Local values live in .env.local (untracked); .env is kept for older checkouts.
for (const file of [".env.local", ".env"]) {
  try {
    process.loadEnvFile?.(file);
  } catch {
    // A missing file is fine; the auth checks are skipped without a Supabase URL.
  }
}

// The canonical origin, from the one place the deploy scripts keep it (scripts/site-url.mjs),
// read after the env files above so SITE_URL there can move it.
const DEFAULT_BASE = siteUrl();
const VIDEO_RECORDS = path.resolve("src/assets/video");
const POLICY_SOURCE = path.resolve("src/routes/privacy.tsx");

const { values } = parseArgs({
  options: {
    base: { type: "string", default: DEFAULT_BASE },
    expect: { type: "string" },
    "skip-commit": { type: "boolean", default: false },
    "skip-auth": { type: "boolean", default: false },
    "skip-health": { type: "boolean", default: false },
    "skip-worker": { type: "boolean", default: false },
    help: { type: "boolean", short: "h", default: false },
  },
});

if (values.help) {
  console.log(`Usage: node scripts/verify-deploy.mjs [options]

  --base <url>    Site to check (default: ${DEFAULT_BASE})
  --expect <sha>  Commit /version.json must name (default: local HEAD); a different
                  commit fails the check
  --skip-commit   Only check the page and video responses (local previews)
  --skip-auth     Skip the Supabase Auth redirect checks
  --skip-health   Skip the /health.json readiness check (local previews
                  without server secrets)
  --skip-worker   Skip the /sw.js and offline-file checks (a dev preview serves neither)
  -h, --help      Show this help`);
  process.exit(0);
}

const base = values.base.replace(/\/+$/, "");
// Canonical, sitemap and robots are built from SITE_URL: the production host by
// default, but a local preview answers on its own origin, so both are accepted.
const knownOrigins = new Set([new URL(base).origin, new URL(DEFAULT_BASE).origin]);
const SITE_SOURCE = path.resolve("src/content/site.ts");
const failures = [];
const pass = (message) => console.log(`✓ ${message}`);
const fail = (message) => {
  failures.push(message);
  console.log(`✗ ${message}`);
};

function git(args) {
  return execFileSync("git", args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  }).trim();
}

let expected = values.expect;
if (!values["skip-commit"] && !expected) {
  try {
    expected = git(["rev-parse", "HEAD"]);
  } catch {
    fail("could not read local HEAD; pass --expect <sha> or --skip-commit");
  }
}

const assets = readdirSync(VIDEO_RECORDS)
  .filter((name) => name.endsWith(".mp4.asset.json"))
  .map((name) => {
    const record = JSON.parse(readFileSync(path.join(VIDEO_RECORDS, name), "utf8"));
    return { name: name.replace(".asset.json", ""), url: record.url, size: record.size };
  });

if (!assets.length) fail("no video asset records found in src/assets/video");

console.log(`Checking ${base}`);
console.log(`Expected commit: ${expected ?? "(not checked)"}\n`);

try {
  const response = await fetch(`${base}/?deploy-check=${Date.now()}`, {
    headers: { "cache-control": "no-cache" },
    redirect: "follow",
  });
  if (!response.ok) {
    fail(`page: expected 200, got ${response.status}`);
  } else {
    pass("page responds 200");
    await response.body?.cancel().catch(() => {});
  }
} catch (error) {
  fail(`page: ${error.message}`);
}

/**
 * The section copy the policy page renders, read from the route so the check
 * follows the text instead of a duplicate list that could drift from it. A
 * source it cannot parse yields an empty list, which fails the check below.
 */
function policySections() {
  let source;
  try {
    source = readFileSync(POLICY_SOURCE, "utf8");
  } catch {
    return [];
  }
  const decode = (value) => value.replace(/\\"/g, '"').replace(/\\\\/g, "\\");
  return [...source.matchAll(/\[\s*"((?:[^"\\]|\\.)*)",\s*"((?:[^"\\]|\\.)*)",\s*\]/g)].map(
    (match) => ({ title: decode(match[1]), body: decode(match[2]) }),
  );
}

const policy = policySections();
const collapse = (value) => value.replace(/\s+/g, " ").trim();

try {
  const response = await fetch(`${base}/privacy?deploy-check=${Date.now()}`, {
    headers: { "cache-control": "no-cache" },
    redirect: "follow",
  });
  if (!response.ok) {
    fail(`privacy page: expected 200, got ${response.status}`);
  } else {
    const html = collapse(await response.text());
    if (!policy.length) {
      fail(
        "privacy page: no sections could be read from src/routes/privacy.tsx, so the page cannot be vouched for",
      );
    } else {
      const required = [
        { label: "the policy heading", text: "Політика конфіденційності" },
        ...policy.map(({ title, body }) => ({ label: `section “${title}”`, text: body })),
      ];
      const missing = required.filter(({ text }) => !html.includes(collapse(text)));
      if (missing.length) {
        fail(`privacy page: missing ${missing.map(({ label }) => label).join(", ")}`);
      } else {
        pass(`privacy page serves its heading and all ${policy.length} policy sections`);
      }
    }
  }
} catch (error) {
  fail(`privacy page: ${error.message}`);
}

/**
 * Grown-up paths are read from src/content/site.ts so this check follows the list the
 * sitemap and robots.txt are built from, instead of a copy that could drift from it.
 */
function privatePaths() {
  try {
    const source = readFileSync(SITE_SOURCE, "utf8");
    const list = source.match(/export const PRIVATE_PATHS\s*=\s*\[([\s\S]*?)\]/)?.[1] ?? "";
    return [...list.matchAll(/"([^"]+)"/g)].map((match) => match[1]);
  } catch {
    return [];
  }
}

const canonicalHrefs = (html) =>
  [...html.matchAll(/<link\b[^>]*\brel=["']canonical["'][^>]*>/gi)].map(
    (match) => match[0].match(/\bhref=["']([^"']*)["']/i)?.[1] ?? "",
  );

/** One canonical per page, absolute, pointing at that same page. */
async function checkCanonical(pagePath, label) {
  try {
    const response = await fetch(`${base}${pagePath}?deploy-check=${Date.now()}`, {
      headers: { "cache-control": "no-cache" },
      redirect: "follow",
    });
    if (!response.ok) {
      fail(`${label}: expected 200, got ${response.status}`);
      return;
    }
    const found = canonicalHrefs(await response.text());
    if (found.length !== 1) {
      fail(`${label}: expected one canonical link, found ${found.length}`);
      return;
    }
    let url;
    try {
      url = new URL(found[0]);
    } catch {
      fail(`${label}: canonical ${found[0] || "(missing href)"} is not an absolute URL`);
      return;
    }
    const expectedPath = pagePath === "/" ? "/" : pagePath;
    if (url.pathname !== expectedPath) {
      fail(`${label}: canonical points at ${url.pathname}, expected ${expectedPath}`);
    } else if (!knownOrigins.has(url.origin)) {
      fail(
        `${label}: canonical points at ${url.origin}, expected ${[...knownOrigins].join(" or ")}`,
      );
    } else {
      pass(`${label}: ${url.href}`);
    }
  } catch (error) {
    fail(`${label}: ${error.message}`);
  }
}

await checkCanonical("/", "canonical link");
await checkCanonical("/privacy", "canonical link on /privacy");

const grownUpPaths = privatePaths();
if (!grownUpPaths.length) {
  fail("sitemap: could not read PRIVATE_PATHS from src/content/site.ts to rule them out");
}
// Remembered from the sitemap so robots.txt has to advertise the same host.
let sitemapOrigin = null;
try {
  const response = await fetch(`${base}/sitemap.xml?deploy-check=${Date.now()}`, {
    headers: { "cache-control": "no-cache" },
    redirect: "follow",
  });
  if (!response.ok) {
    fail(`sitemap: expected 200, got ${response.status}`);
  } else {
    const type = response.headers.get("content-type") ?? "";
    const xml = await response.text();
    const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1]);
    const urls = locs.map((loc) => {
      try {
        return new URL(loc);
      } catch {
        return null;
      }
    });
    const origins = [...new Set(urls.filter(Boolean).map((url) => url.origin))];
    const privateLoc = urls.find(
      (url) =>
        url && grownUpPaths.some((p) => url.pathname === p || url.pathname.startsWith(`${p}/`)),
    );
    if (!/xml/.test(type)) {
      fail(`sitemap: content-type is ${type || "(missing)"}, expected XML`);
    } else if (!locs.length || urls.some((url) => !url)) {
      fail(
        `sitemap: ${locs.length ? "some <loc> entries are not absolute URLs" : "lists no pages"}`,
      );
    } else if (!xml.includes("<urlset")) {
      fail("sitemap: missing the <urlset> element");
    } else if (privateLoc) {
      fail(`sitemap: publishes grown-up page ${privateLoc.pathname}`);
    } else if (origins.length !== 1 || !knownOrigins.has(origins[0])) {
      fail(
        `sitemap: urls point at ${origins.join(", ") || "(none)"}, expected ${[...knownOrigins].join(" or ")}`,
      );
    } else if (locs.length < 20) {
      fail(`sitemap: lists only ${locs.length} pages, expected at least 20`);
    } else {
      sitemapOrigin = origins[0];
      pass(`sitemap: ${locs.length} absolute public pages for ${origins[0]}`);
    }
  }
} catch (error) {
  fail(`sitemap: ${error.message}`);
}

/**
 * robots.txt is generated from the same SITE_URL, so its Sitemap line must name the
 * host the sitemap is actually served from. A static public/robots.txt could shadow
 * the route and drift to another host without any visible symptom.
 */
try {
  const response = await fetch(`${base}/robots.txt?deploy-check=${Date.now()}`, {
    headers: { "cache-control": "no-cache" },
    redirect: "follow",
  });
  if (!response.ok) {
    fail(`robots.txt: expected 200, got ${response.status}`);
  } else {
    const type = response.headers.get("content-type") ?? "";
    const text = await response.text();
    const line = text.match(/^Sitemap:\s*(\S+)\s*$/m)?.[1] ?? "";
    let sitemapUrl = null;
    try {
      sitemapUrl = new URL(line);
    } catch {
      sitemapUrl = null;
    }
    const missing = grownUpPaths.filter((p) => !new RegExp(`^Disallow: ${p}$`, "m").test(text));
    if (!/^text\/plain/.test(type)) {
      fail(`robots.txt: content-type is ${type || "(missing)"}, expected text/plain`);
    } else if (!sitemapUrl) {
      fail(`robots.txt: Sitemap line ${line || "(missing)"} is not an absolute URL`);
    } else if (sitemapUrl.pathname !== "/sitemap.xml") {
      fail(`robots.txt: Sitemap points at ${sitemapUrl.pathname}, expected /sitemap.xml`);
    } else if (sitemapOrigin && sitemapUrl.origin !== sitemapOrigin) {
      fail(
        `robots.txt: Sitemap points at ${sitemapUrl.origin}, but the sitemap is served for ${sitemapOrigin}`,
      );
    } else if (!sitemapOrigin && !knownOrigins.has(sitemapUrl.origin)) {
      fail(
        `robots.txt: Sitemap points at ${sitemapUrl.origin}, expected ${[...knownOrigins].join(" or ")}`,
      );
    } else if (missing.length) {
      fail(`robots.txt: does not disallow ${missing.join(", ")}`);
    } else {
      pass(`robots.txt: advertises ${sitemapUrl.href} and keeps grown-up pages out`);
    }
  }
} catch (error) {
  fail(`robots.txt: ${error.message}`);
}

/**
 * The origin is one value per layer so a domain switch is three edits, not fourteen: the app
 * keeps it in src/content/site-url.ts, these scripts in scripts/site-url.mjs, and the probe
 * and alert messages in public.deploy_site_url(). Three copies is also three chances to miss
 * one, and a site whose sitemap and alert links disagree still answers every other check, so
 * this is what notices. The database value is read from the deployed function's stored
 * definition through schema_snapshot(), with the publishable key — deploy_site_url() itself
 * needs no public grant for that.
 */
try {
  const agreement = await checkSiteOriginAgreement();
  if (agreement.ok) {
    pass(agreement.line);
  } else {
    for (const problem of agreement.problems) fail(problem);
  }
} catch (error) {
  fail(`site origin: ${error.message}`);
}

/**
 * /sw.js is the one file an installed app re-fetches to discover a deploy, so it must be
 * revalidated on every fetch: any freshness window is a window in which an installed app
 * cannot see a deploy. The takeover flags are what let a new worker replace the old one and
 * claim the open page at once, so a hosting header change cannot undo either silently.
 *
 * The precache check is the probe's, run within minutes of a deploy instead of waiting for
 * the next quarter-hourly run: a build that shipped the preview kill switch answers every
 * page normally and removes the caches offline reopening depends on, so the files have to
 * be named in the worker itself. Quoted markers, so `fallbackURL:"/offline.html"` cannot
 * pass for a precached entry.
 */

/** The longest freshness any max-age/s-maxage on the header allows, in seconds; 0 if none. */
function longestCacheLifetime(cacheControl) {
  return [...cacheControl.matchAll(/(?:s-maxage|max-age)\s*=\s*"?(\d+)/gi)].reduce(
    (longest, match) => Math.max(longest, Number(match[1])),
    0,
  );
}

if (values["skip-worker"]) {
  console.log("• worker: skipped by --skip-worker");
} else {
  try {
    // Fetched at its real URL: a cache buster would hide what an installed app receives.
    const response = await fetch(`${base}/sw.js`, {
      headers: { "cache-control": "no-cache" },
      redirect: "follow",
    });
    if (!response.ok) {
      fail(`worker: expected 200, got ${response.status}`);
    } else {
      const cacheControl = (response.headers.get("cache-control") ?? "").trim();
      const type = response.headers.get("content-type") ?? "";
      const source = await response.text();
      const lifetime = longestCacheLifetime(cacheControl);
      const problems = [];
      // no-cache/no-store, or max-age/s-maxage=0, means every fetch revalidates.
      if (!cacheControl) {
        problems.push("no cache-control, so a host may cache it heuristically");
      } else if (/\bimmutable\b/i.test(cacheControl)) {
        problems.push(`cache-control "${cacheControl}" calls it immutable`);
      } else if (!/\b(?:no-cache|no-store)\b/i.test(cacheControl) && lifetime > 0) {
        problems.push(
          `cache-control "${cacheControl}" allows reuse for ${lifetime}s without revalidating`,
        );
      }
      if (!/javascript/i.test(type)) problems.push(`content-type is ${type || "(missing)"}`);
      const missing = [
        /skipWaiting\s*\(/.test(source) ? null : "skipWaiting()",
        /(?:clientsClaim|clients\.claim)\s*\(/.test(source) ? null : "clientsClaim()",
      ].filter(Boolean);
      if (missing.length) {
        problems.push(`it no longer activates immediately (${missing.join(" and ")} missing)`);
      }
      const unlisted = ['"offline.html"', '"manifest.webmanifest"'].filter(
        (file) => !source.includes(file),
      );
      if (unlisted.length) problems.push(`it no longer precaches ${unlisted.join(" and ")}`);
      if (problems.length) {
        fail(`worker: ${problems.join("; ")}`);
      } else {
        pass(
          `worker: revalidated on every fetch (${cacheControl}), carries the takeover flags and precaches the offline files`,
        );
      }
    }
  } catch (error) {
    fail(`worker: ${error.message}`);
  }
}

if (!values["skip-worker"]) {
  // The worker names these two files; naming them is not serving them. A precache entry that
  // 404s still installs — Workbox records the failure — so offline navigation would fall back
  // to nothing while every other check stays green.
  try {
    const response = await fetch(`${base}/offline.html`, {
      headers: { "cache-control": "no-cache" },
      redirect: "follow",
    });
    const type = response.headers.get("content-type") ?? "";
    const body = await response.text();
    const problems = [];
    if (!response.ok) problems.push(`expected 200, got ${response.status}`);
    if (!/text\/html/i.test(type)) problems.push(`content-type is ${type || "(missing)"}`);
    if (!body.includes("<title>Без мережі")) problems.push("it is not the offline page");
    if (problems.length) {
      fail(`offline page: ${problems.join("; ")}`);
    } else {
      pass("offline page: /offline.html answers 200 with the offline fallback's title");
    }
  } catch (error) {
    fail(`offline page: ${error.message}`);
  }

  try {
    const response = await fetch(`${base}/manifest.webmanifest`, {
      headers: { "cache-control": "no-cache" },
      redirect: "follow",
    });
    const type = response.headers.get("content-type") ?? "";
    const body = await response.text();
    const problems = [];
    if (!response.ok) problems.push(`expected 200, got ${response.status}`);
    if (!/json/i.test(type)) problems.push(`content-type is ${type || "(missing)"}`);
    let manifest = null;
    try {
      manifest = JSON.parse(body);
    } catch {
      manifest = null;
    }
    if (typeof manifest?.short_name !== "string" || !manifest.short_name) {
      problems.push("it is not the app manifest");
    }
    if (problems.length) {
      fail(`manifest: ${problems.join("; ")}`);
    } else {
      pass("manifest: /manifest.webmanifest answers 200 as the app manifest");
    }
  } catch (error) {
    fail(`manifest: ${error.message}`);
  }
}

if (values["skip-health"]) {
  console.log("• health endpoint: skipped by --skip-health");
} else {
  try {
    const response = await fetch(`${base}/health.json?deploy-check=${Date.now()}`, {
      headers: { "cache-control": "no-cache" },
      redirect: "follow",
    });
    // A 503 is the readiness answer, not an unreadable one: read its body so the
    // reason below names the database instead of only the status code.
    if (!response.ok && response.status !== 503) {
      fail(`health endpoint: expected 200, got ${response.status}`);
    } else {
      const report = await response.json();
      const database = report?.database ?? {};
      const ai = report?.ai ?? {};
      const problems = [];
      // AI off is a supported mode: the app serves written fallbacks and says so,
      // so a missing key or AI_DISABLED is named rather than counted as broken.
      let aiMode = "";
      if (ai.enabled === true) {
        aiMode = "AI is available";
      } else if (ai.disabled === true || ai.offReason === "disabled") {
        aiMode = "AI is off because AI_DISABLED is set on this deployment (containment mode)";
      } else if (ai.offReason === "no_key") {
        aiMode =
          "AI is off because no model key is set on the host, so the app serves its written fallbacks";
      } else if (ai.enabled === false) {
        // Any other reason (a preview deployment labelling itself production, or a
        // reason this check has never seen) is a state nobody chose, so it stays red.
        problems.push(`AI is off for an unexpected reason (${ai.offReason ?? "none reported"})`);
      } else {
        problems.push("the health endpoint reports no ai section, so the AI mode is unknown");
      }
      // Independent of AI: a production host calling itself preview is a misconfiguration.
      if (report?.environment && report.environment !== "production") {
        problems.push(`this deployment reports itself as ${report.environment}, not production`);
      }
      if (database.reachable !== true) {
        problems.push("the app cannot reach its database");
      }
      // supabase-env.ts uses the project this build was created against, so a
      // different runtime SUPABASE_URL is ignored rather than breaking auth.
      if (database.runtimeOverride === true) {
        console.log(
          `• health endpoint: the host's SUPABASE_URL (${database.runtimeProject}) is ignored; this build uses ${database.project}`,
        );
      }
      const functions = database.functions ?? {};
      for (const name of ["reserve_ai_credit", "delete_my_account"]) {
        if (functions[name] !== true) {
          problems.push(`database function ${name} is missing (apply supabase/migrations)`);
        }
      }
      if (problems.length) {
        fail(`health endpoint reports the app is not ready: ${problems.join("; ")}`);
      } else {
        pass(
          `health endpoint reports ${database.project ?? "the configured project"} reachable with its required database functions; ${aiMode}`,
        );
      }
    }
  } catch (error) {
    fail(`health endpoint: ${error.message}`);
  }
}

/** The same commit, even when one side is abbreviated (7 characters or more). */
function sameCommit(a, b) {
  const x = a.toLowerCase();
  const y = b.toLowerCase();
  if (x === y) return true;
  const [shorter, longer] = x.length <= y.length ? [x, y] : [y, x];
  return shorter.length >= 7 && longer.startsWith(shorter);
}

if (!values["skip-commit"] && expected) {
  // A deployment that cannot name its commit is exactly the stale case.
  const deployed = await deployedCommitFromVersionFile();
  if (!deployed) {
    fail(
      `deployed commit: ${base}/version.json does not name a commit, so this cannot be ${expected.slice(0, 7)} — the deployment is stale, missing the file, or blocked`,
    );
  } else if (sameCommit(deployed, expected)) {
    pass(`deployed commit ${deployed.slice(0, 7)} matches ${expected.slice(0, 7)}`);
  } else {
    fail(
      `deployed commit ${deployed.slice(0, 7)} does not match ${expected.slice(0, 7)} — the live site is stale or serving a different build`,
    );
  }
}

function parseRedirect(location) {
  try {
    return new URL(location);
  } catch {
    return null;
  }
}

/**
 * The build writes version.json beside the deployed files, naming the commit it came
 * from. It is fetched with a cache-buster so a cached copy cannot report an old commit.
 */
async function deployedCommitFromVersionFile() {
  try {
    const response = await fetch(`${base}/version.json?deploy-check=${Date.now()}`, {
      headers: { "cache-control": "no-cache" },
      redirect: "follow",
    });
    if (!response.ok) return null;
    const payload = JSON.parse(await response.text());
    return typeof payload?.commit === "string" && /^[0-9a-f]{7,40}$/i.test(payload.commit)
      ? payload.commit
      : null;
  } catch {
    return null;
  }
}

/** Uses an expired token, so this only exercises redirect validation. */
async function probeAuthRedirect(supabaseUrl, redirectTo) {
  const params = new URLSearchParams({
    token: "deploy-check-invalid-token",
    type: "signup",
  });
  if (redirectTo) params.set("redirect_to", redirectTo);
  const response = await fetch(`${supabaseUrl}/auth/v1/verify?${params.toString()}`, {
    redirect: "manual",
  });
  await response.body?.cancel().catch(() => {});
  return { status: response.status, location: response.headers.get("location") ?? "" };
}

if (values["skip-auth"]) {
  console.log("• auth redirects: skipped by --skip-auth");
} else if (base !== DEFAULT_BASE) {
  console.log("• auth redirects: skipped for a custom --base");
} else {
  const supabaseUrl = (
    process.env["VITE_SUPABASE_URL"] ||
    process.env["SUPABASE_URL"] ||
    ""
  ).replace(/\/+$/, "");
  if (!supabaseUrl) {
    console.log("• auth redirects: skipped (VITE_SUPABASE_URL is not set)");
  } else {
    const site = new URL(base).origin;
    try {
      const fallback = await probeAuthRedirect(supabaseUrl);
      const fallbackUrl = parseRedirect(fallback.location);
      const lovablePublished = process.env["LOVABLE_PUBLISHED_URL"]
        ? new URL(process.env["LOVABLE_PUBLISHED_URL"]).origin
        : null;
      const acceptedFallbackOrigins = new Set([site, lovablePublished].filter(Boolean));
      if (
        fallback.status !== 303 ||
        !fallbackUrl ||
        !acceptedFallbackOrigins.has(fallbackUrl.origin) ||
        fallbackUrl.pathname !== "/" ||
        !fallbackUrl.hash.startsWith("#error=")
      ) {
        fail(
          `auth Site URL: expected a fallback to ${[...acceptedFallbackOrigins].join(" or ")}/, got ${fallback.location || `HTTP ${fallback.status}`}`,
        );
      } else {
        pass(`auth Site URL falls back to approved app origin ${fallbackUrl.origin}/`);
      }

      const signup = await probeAuthRedirect(
        supabaseUrl,
        `${site}/caregiver-login?redirect=%2Fparents`,
      );
      const signupUrl = parseRedirect(signup.location);
      if (
        signup.status !== 303 ||
        !signupUrl ||
        signupUrl.origin !== site ||
        signupUrl.pathname !== "/caregiver-login" ||
        signupUrl.searchParams.get("redirect") !== "/parents" ||
        !signupUrl.hash.startsWith("#error=")
      ) {
        fail(
          `auth signup callback: ${site}/caregiver-login was not honored — add it to Supabase Auth → Redirect URLs`,
        );
      } else {
        pass("auth signup callback /caregiver-login is allowed");
      }

      const reset = await probeAuthRedirect(supabaseUrl, `${site}/reset-password`);
      const resetUrl = parseRedirect(reset.location);
      if (
        reset.status !== 303 ||
        !resetUrl ||
        resetUrl.origin !== site ||
        resetUrl.pathname !== "/reset-password" ||
        !resetUrl.hash.startsWith("#error=")
      ) {
        fail(
          `auth reset callback: ${site}/reset-password was not honored — add it to Supabase Auth → Redirect URLs`,
        );
      } else {
        pass("auth reset callback /reset-password is allowed");
      }

      const foreign = await probeAuthRedirect(supabaseUrl, "https://example.com/caregiver-login");
      if (parseRedirect(foreign.location)?.origin === "https://example.com") {
        fail(
          "auth redirects: foreign origin example.com was honored — remove wildcard entries from Supabase Auth → Redirect URLs",
        );
      } else {
        pass("auth redirects: foreign origin is rejected");
      }
    } catch (error) {
      fail(`auth redirects: ${error.message}`);
    }
  }
}

let streamed = 0;
for (const asset of assets) {
  if (!asset.url?.startsWith("/media/video/")) {
    fail(`${asset.name}: record does not point at /media/video`);
    continue;
  }
  try {
    const response = await fetch(base + asset.url, {
      headers: { range: "bytes=0-1", "cache-control": "no-cache" },
      redirect: "follow",
    });
    const type = response.headers.get("content-type") ?? "";
    const range = response.headers.get("content-range") ?? "";
    const total = Number(range.split("/").pop());
    let body = null;
    if (response.status === 206) body = await response.arrayBuffer();
    else await response.body?.cancel().catch(() => {});

    if (response.status !== 206) {
      fail(`${asset.name}: expected 206, got ${response.status}`);
    } else if (!type.startsWith("video/mp4")) {
      fail(`${asset.name}: content-type ${type || "(missing)"}`);
    } else if (total !== asset.size) {
      fail(`${asset.name}: content-range total ${range || "(missing)"}, expected ${asset.size}`);
    } else if (body.byteLength !== 2) {
      fail(`${asset.name}: range body was ${body.byteLength} bytes, expected 2`);
    } else {
      pass(`${asset.name}: 206, ${total} bytes`);
      streamed++;
    }
  } catch (error) {
    fail(`${asset.name}: ${error.message}`);
  }
}

console.log(`\n${streamed}/${assets.length} video assets stream correctly.`);
if (failures.length) {
  console.error(`${failures.length} check(s) failed.`);
  process.exit(1);
}
console.log("Deployment looks healthy.");
