/**
 * Readiness facts for the deployed app, reported as booleans only.
 *
 * The app's AI features fail closed when their database limiter or the model key
 * is missing, which is the safe behaviour but was also invisible: the site
 * answered 200 while every story returned "try a prepared story". This probe
 * turns that state into a fact a deploy check can read.
 *
 * Nothing secret is returned — no key, URL or error text — so the endpoint can
 * stay public. Function existence is probed through PostgREST: a missing
 * function answers 404 (PGRST202), while an existing one that anonymous callers
 * may not execute answers 401/403. No argument reaches a real call, and the
 * functions are definer functions whose rejection happens before any write.
 */

export interface HealthReport {
  ok: boolean;
  checkedAt: string;
  ai: { providerKey: boolean };
  database: {
    reachable: boolean;
    /** Hostname of the project the server probed; already public in the client bundle. */
    project: string | null;
    functions: Record<string, boolean>;
  };
}

/** Functions the app cannot work without, with the arguments PostgREST needs to resolve them. */
export const REQUIRED_FUNCTIONS: Record<string, string[]> = {
  reserve_ai_credit: [
    "p_kind",
    "p_cost",
    "p_user_daily_limit",
    "p_burst_limit",
    "p_global_daily_limit",
  ],
  delete_my_account: [],
};

type FetchLike = typeof fetch;

interface HealthEnv {
  supabaseUrl?: string | undefined;
  supabaseKey?: string | undefined;
  providerKey?: string | undefined;
}

function readEnv(): HealthEnv {
  const env = typeof process === "undefined" ? {} : process.env;
  // The VITE_ names are what the browser client is built with; probe the same
  // project it uses, so a stale server-only override cannot report a different
  // database than the one the app actually reads.
  return {
    supabaseUrl: env["VITE_SUPABASE_URL"] || env["SUPABASE_URL"],
    supabaseKey: env["VITE_SUPABASE_PUBLISHABLE_KEY"] || env["SUPABASE_PUBLISHABLE_KEY"],
    providerKey: env["LOVABLE_API_KEY"],
  };
}

/**
 * True when the named RPC exists in the exposed schema. PostgREST only answers
 * 404 when it cannot resolve the function at all; a permission refusal or an
 * argument rejection still proves the function is deployed.
 */
export async function functionExists(
  env: Pick<HealthEnv, "supabaseUrl" | "supabaseKey">,
  name: string,
  args: readonly string[],
  fetchImpl: FetchLike,
): Promise<boolean> {
  const url = env.supabaseUrl?.replace(/\/+$/, "");
  if (!url || !env.supabaseKey) return false;
  const body = Object.fromEntries(args.map((arg) => [arg, null]));
  const response = await fetchImpl(`${url}/rest/v1/rpc/${name}`, {
    method: "POST",
    headers: {
      apikey: env.supabaseKey,
      "content-type": "application/json",
      accept: "application/json",
      "cache-control": "no-cache",
    },
    body: JSON.stringify(body),
    redirect: "follow",
  });
  await response.body?.cancel().catch(() => {});
  return response.status !== 404;
}

/** Resolves the readiness report. A probe that cannot be made counts as missing. */
export async function healthReport(
  env: HealthEnv = readEnv(),
  fetchImpl: FetchLike = fetch,
): Promise<HealthReport> {
  let reachable = true;
  const functions: Record<string, boolean> = {};
  if (!env.supabaseUrl || !env.supabaseKey) {
    reachable = false;
    for (const name of Object.keys(REQUIRED_FUNCTIONS)) functions[name] = false;
  } else {
    for (const [name, args] of Object.entries(REQUIRED_FUNCTIONS)) {
      try {
        functions[name] = await functionExists(env, name, args, fetchImpl);
      } catch {
        functions[name] = false;
        reachable = false;
      }
    }
  }

  const providerKey = Boolean(env.providerKey);
  const allFunctions = Object.values(functions).every(Boolean);
  const project = (() => {
    try {
      return env.supabaseUrl ? new URL(env.supabaseUrl).hostname : null;
    } catch {
      return null;
    }
  })();
  return {
    ok: reachable && allFunctions && providerKey,
    checkedAt: new Date().toISOString(),
    ai: { providerKey },
    database: { reachable, project, functions },
  };
}
