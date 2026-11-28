/**
 * The one backend this app is allowed to talk to.
 *
 * `ftqdpebplmucvnzyltry` was the original project. It belongs to no account we can
 * reach, so it cannot be administered, repaired or migrated, and its auth Site URL
 * still points at a host that is gone. A build that still names it — because a host's
 * environment was set before the move, or a generator rewrote it — is redirected here
 * instead of quietly serving a backend nobody can fix.
 *
 * Anything that names a different project is left exactly as configured, so previews,
 * forks and a future migration are unaffected. Once every host carries the new values
 * this file can be deleted and the environment used directly again.
 */
export const SUPABASE_PROJECT_REF = "pahlmmtskmlrhcuevdyc";
export const SUPABASE_URL = `https://${SUPABASE_PROJECT_REF}.supabase.co`;

/**
 * Publishable, not secret: it ships inside the client bundle by design, and row level
 * security is what protects the data. The service role key is never placed here.
 */
export const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_OKdHHHO5acnptv7wdh54pQ_xgMjlsDw";

const RETIRED_PROJECT_REF = "ftqdpebplmucvnzyltry";

/** True when a configured URL or ref still names the project that cannot be reached. */
export function namesRetiredProject(configured: string | undefined | null): boolean {
  if (typeof configured !== "string" || !configured) return false;
  return configured.includes(RETIRED_PROJECT_REF);
}

export function resolveSupabaseProjectRef(configured: string | undefined): string {
  if (!configured || namesRetiredProject(configured)) return SUPABASE_PROJECT_REF;
  return configured;
}

export interface SupabaseTarget {
  url: string;
  key: string;
  redirected: boolean;
}

/**
 * The URL and publishable key a client should use. A retired project (or a missing
 * configuration) resolves to the supported one; every other value passes through.
 */
export function resolveSupabaseTarget(
  configuredUrl: string | undefined,
  configuredKey: string | undefined,
): SupabaseTarget {
  const redirected = !configuredUrl || namesRetiredProject(configuredUrl);
  return {
    url: redirected ? SUPABASE_URL : (configuredUrl as string),
    key: redirected || !configuredKey ? SUPABASE_PUBLISHABLE_KEY : configuredKey,
    redirected,
  };
}
