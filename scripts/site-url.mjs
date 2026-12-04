/**
 * The one canonical origin for the deploy scripts.
 *
 * `verify-deploy.mjs` checks it, `deploy-alert-drill.mjs` posts its drill beacon to it, and
 * the deploy-health workflows ask this file rather than repeating the address in YAML. A
 * custom domain is a change here (or to `SITE_URL` in the environment), not an edit in every
 * script — the app keeps its own copy in `src/content/site-url.ts` and the database in
 * `public.deploy_site_url()`.
 *
 * It is a function, not a constant, because the scripts load `.env.local` after their
 * imports run: computing the value at call time is what lets that file set `SITE_URL`.
 * `SITE_URL` wins over `VITE_SITE_URL` so a check can point at a preview without changing
 * the app's build-time value.
 */
export const DEFAULT_SITE_URL = "https://kryla-dobra-vnutrishnoho-svitu.vercel.app";

export function siteUrl() {
  return (process.env["SITE_URL"] || process.env["VITE_SITE_URL"] || DEFAULT_SITE_URL).replace(
    /\/+$/,
    "",
  );
}
