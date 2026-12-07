/**
 * Whether the three copies of the published origin still say the same thing.
 *
 * The origin is one value per layer: `src/content/site-url.ts` for the app (canonical links,
 * `og:url`, sitemap and robots), `scripts/site-url.mjs` for `verify:deploy`, the drill and the
 * two workflows that ask it, and `public.deploy_site_url()` for the links inside the probe
 * verdicts and every alert message. That is what makes a domain switch three edits instead
 * of fourteen — and it is also what lets one layer be missed: the app can serve sitemap and
 * canonical links on the new host while an alert message still points at the old one, and
 * nothing else in the deployment would notice.
 *
 * The comparison is strict about the origin and lenient about spelling: every value is
 * reduced to `new URL(value).origin`, so a trailing slash, a path or a capitalised host is
 * the same origin, while a different scheme, host or port is not. A layer that cannot be read
 * is a failure too, not a layer to skip: "the three agree" is only true when all three were
 * seen.
 *
 * Kept free of I/O so the rules can be tested without a database or a checkout.
 */

const ABSOLUTE_ORIGIN = /https?:\/\/[^\s"'`<>()]+/gi;

/**
 * @param {unknown} value a URL, with or without a path or trailing slash
 * @returns {string | null} its origin, lowercased; null when it is not an absolute http(s) URL
 */
export function originOf(value) {
  const text = String(value ?? "").trim();
  if (!text) return null;
  try {
    const url = new URL(text);
    return url.protocol === "http:" || url.protocol === "https:" ? url.origin.toLowerCase() : null;
  } catch {
    return null;
  }
}

/**
 * The one origin a source file or a stored function body names.
 *
 * The app module and the SQL function each hold a single address by contract, so finding two
 * distinct origins there means the copy this check reads is no longer the "one value" it
 * claims to be — red, rather than picking whichever came first.
 *
 * @param {unknown} text source text, such as `src/content/site-url.ts` or a function body
 * @returns {{ origin: string | null, problem: string | null }}
 */
export function singleOriginIn(text) {
  const origins = [
    ...new Set(
      (String(text ?? "").match(ABSOLUTE_ORIGIN) ?? [])
        .map((match) => originOf(match))
        .filter((origin) => origin !== null),
    ),
  ];
  if (origins.length === 1) return { origin: origins[0], problem: null };
  if (origins.length === 0) {
    return { origin: null, problem: "names no absolute http(s) origin" };
  }
  return {
    origin: null,
    problem: `names ${origins.length} different origins (${origins.join(", ")})`,
  };
}

/** Where each layer keeps its value, in the order the messages name them. */
export const ORIGIN_LAYERS = [
  { layer: "app", where: "src/content/site-url.ts" },
  { layer: "scripts", where: "scripts/site-url.mjs" },
  { layer: "database", where: "public.deploy_site_url()" },
];

/**
 * @param {Record<string, { origin?: string | null, problem?: string | null }>} [layers]
 *   one entry per `ORIGIN_LAYERS` key: the origin it names, or why it has none
 * @returns {{ ok: boolean, problems: string[], line: string }}
 */
export function compareSiteOrigins(layers = {}) {
  /** @type {string[]} */
  const problems = [];
  /** @type {{ where: string, origin: string }[]} */
  const named = [];

  for (const { layer, where } of ORIGIN_LAYERS) {
    const entry = layers[layer] ?? {};
    if (entry.problem) {
      problems.push(
        `site origin: ${where} ${entry.problem}, so the three layers were not compared.`,
      );
    } else if (!entry.origin) {
      problems.push(
        `site origin: ${where} names no usable http(s) origin, so the three layers were not compared.`,
      );
    } else {
      named.push({ where, origin: entry.origin });
    }
  }
  if (problems.length > 0) return { ok: false, problems, line: "" };

  const distinct = [...new Set(named.map(({ origin }) => origin))];
  if (distinct.length > 1) {
    const list = named.map(({ where, origin }) => `${where} names ${origin}`).join(", ");
    return {
      ok: false,
      problems: [
        `site origin: ${list}. A domain switch has to update all three layers — the app's src/content/site-url.ts, scripts/site-url.mjs, and a migration that redefines public.deploy_site_url() and is applied to production — or the sitemap, the alert messages and the deploy checks will point at different hosts.`,
      ],
      line: "",
    };
  }

  return {
    ok: true,
    problems: [],
    line: `site origin: the app, the deploy scripts and deploy_site_url() all name ${distinct[0]}`,
  };
}
