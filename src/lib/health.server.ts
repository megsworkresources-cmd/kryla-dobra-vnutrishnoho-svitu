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
import { aiOffReasonFor, aiSwitchEngaged, type AiOffReason } from "./ai-key.server";
import { supabaseProjectUrl, supabasePublishableKey } from "./supabase-env";

export interface HealthReport {
  ok: boolean;
  checkedAt: string;
  /** Vercel's own deployment environment; "unknown" when the host sets none. */
  environment: "production" | "preview" | "development" | "unknown";
  ai: {
    providerKey: boolean;
    /**
     * `AI_DISABLED` itself, independent of the key. `enabled:false` alone proves
     * nothing: a host that never had a key reports it too. A containment check
     * asserts this field or `offReason:"disabled"`, not `enabled`. Reported even
     * when the switch wins over a missing key, so both facts stay visible.
     */
    disabled: boolean;
    /** False on a preview deployment or with AI_DISABLED, even when a key exists. */
    enabled: boolean;
    offReason: AiOffReason | null;
  };
  database: {
    reachable: boolean;
    /** Hostname the app's server actually uses, resolved the same way auth resolves it. */
    project: string | null;
    /** Hostname of a stale runtime SUPABASE_URL, when one is set. */
    runtimeProject: string | null;
    /** True when the host's SUPABASE_URL differs from the project this build uses. */
    runtimeOverride: boolean;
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
  /** A runtime SUPABASE_URL, reported only to explain why it is being ignored. */
  runtimeUrl?: string | undefined;
  /** Vercel's deployment environment, so a preview cannot look like production. */
  vercelEnv?: string | undefined;
  /** The explicit AI off switch, reported as the reason AI is unavailable. */
  aiDisabled?: string | undefined;
}

function readEnv(): HealthEnv {
  const env = typeof process === "undefined" ? {} : process.env;
  return {
    // Exactly what server auth and the user-scoped client resolve to: the
    // build-time project first, runtime variables only as a fallback.
    supabaseUrl: supabaseProjectUrl(),
    supabaseKey: supabasePublishableKey(),
    providerKey: env["LOVABLE_API_KEY"],
    runtimeUrl: env["SUPABASE_URL"],
    vercelEnv: env["VERCEL_ENV"],
    aiDisabled: env["AI_DISABLED"],
  };
}

/**
 * True when the named RPC exists in the exposed schema. PostgREST only answers
 * 404 when it cannot resolve the function at all; a permission refusal or an
 * argument rejection still proves the function is deployed. A 5xx is neither:
 * it means the database is not serving at all (paused, restarting, overloaded),
 * so it throws and counts as unreachable.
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
  // A paused project answers 5xx, and 404 would otherwise make that look like
  // "function missing but reachable"; the endpoint's status code has to say down.
  if (response.status >= 500) throw new Error(`PostgREST answered ${response.status}`);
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
  const disabled = aiSwitchEngaged(env.aiDisabled);
  // The same decision the AI handlers make at request time, so a preview that still
  // has a key cannot report itself as ready to spend production credits.
  const offReason = aiOffReasonFor({
    providerKey: env.providerKey,
    vercelEnv: env.vercelEnv,
    disabled: env.aiDisabled,
  });
  const environment =
    env.vercelEnv === "production" || env.vercelEnv === "preview" || env.vercelEnv === "development"
      ? env.vercelEnv
      : "unknown";
  const allFunctions = Object.values(functions).every(Boolean);
  const host = (value: string | undefined): string | null => {
    try {
      return value ? new URL(value).hostname : null;
    } catch {
      return null;
    }
  };
  const project = host(env.supabaseUrl);
  const runtimeProject = host(env.runtimeUrl);
  const runtimeOverride = Boolean(project && runtimeProject && project !== runtimeProject);
  return {
    // A stale runtime URL is not a failure: supabase-env.ts already prefers the
    // project this build was created against, which is the one the browser uses.
    ok: reachable && allFunctions && providerKey && offReason === null,
    checkedAt: new Date().toISOString(),
    environment,
    ai: { providerKey, disabled, enabled: offReason === null, offReason },
    database: { reachable, project, runtimeProject, runtimeOverride, functions },
  };
}
