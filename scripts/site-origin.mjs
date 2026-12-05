/**
 * Reads the three copies of the published origin and asks whether they agree.
 *
 * `verify:deploy` calls this, so a domain switch that updated two layers is red on the next
 * deploy — and on the next run of `.github/workflows/deploy-health.yml`, which runs the same
 * check on every push to main and once a day — instead of drifting silently until someone
 * notices that a sitemap and an alert message name different hosts.
 *
 * The database side is read the way `db:drift` reads the schema: through the read-only
 * `public.schema_snapshot()` with the publishable key from the committed `.env.production`.
 * `deploy_site_url()` itself has execute revoked from anon and authenticated, and it does
 * not need a grant for this: its stored body holds the same literal a migration redefines,
 * so the check sees the deployed value without adding a public surface.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { callPublicRpc } from "./public-view.mjs";
import { compareSiteOrigins, originOf, singleOriginIn } from "./site-origin-core.mjs";
import { DEFAULT_SITE_URL } from "./site-url.mjs";

const APP_SOURCE = path.resolve("src/content/site-url.ts");

/**
 * The app's own value. The build falls back to it, and canonical links, `og:url`, the sitemap
 * and robots.txt are all built from it, so it is the copy a reader of the site sees.
 *
 * @returns {{ origin: string | null, problem: string | null }}
 */
function appLayer() {
  try {
    return singleOriginIn(readFileSync(APP_SOURCE, "utf8"));
  } catch (error) {
    return { origin: null, problem: `could not be read (${error.message})` };
  }
}

/**
 * The scripts' committed value. `SITE_URL` and `VITE_SITE_URL` move one run — a check aimed
 * at a preview — but not the published origin, so the comparison uses the constant rather
 * than `siteUrl()`.
 *
 * @returns {{ origin: string | null, problem: string | null }}
 */
function scriptsLayer() {
  const origin = originOf(DEFAULT_SITE_URL);
  return origin
    ? { origin, problem: null }
    : { origin: null, problem: "does not hold an absolute http(s) URL in DEFAULT_SITE_URL" };
}

/**
 * The database's value, taken from the deployed definition of `deploy_site_url()`.
 *
 * @returns {Promise<{ origin: string | null, problem: string | null }>}
 */
async function databaseLayer() {
  let snapshot;
  try {
    snapshot = await callPublicRpc("schema_snapshot");
  } catch (error) {
    return {
      origin: null,
      problem: `could not be read through schema_snapshot() (${error.message})`,
    };
  }
  const functions = Array.isArray(snapshot?.functions) ? snapshot.functions : [];
  const definition = functions.find((row) => row?.identity === "public.deploy_site_url()");
  if (!definition) {
    return {
      origin: null,
      problem: "is not deployed in this project, so no migration carrying it has been applied",
    };
  }
  const found = singleOriginIn(definition.body);
  return found.origin
    ? found
    : { origin: null, problem: `${found.problem} in its stored definition` };
}

/**
 * @returns {Promise<{ ok: boolean, problems: string[], line: string }>}
 */
export async function checkSiteOriginAgreement() {
  return compareSiteOrigins({
    app: appLayer(),
    scripts: scriptsLayer(),
    database: await databaseLayer(),
  });
}
