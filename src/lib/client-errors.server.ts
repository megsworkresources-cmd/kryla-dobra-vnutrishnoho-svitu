/**
 * Server side of the beacon.
 *
 * The page sends two words; this re-validates them before anything is written, so a
 * tampered beacon cannot store page text, a stack or a URL. The browser never talks to
 * Supabase for this: one aggregate row per minute, kind and route is written by the
 * definer function `record_client_error`, which also bounds what a flood can store.
 *
 * Nothing here is allowed to fail loudly: a beacon that errors into the page would turn
 * a reporting gap into a second visible bug.
 */
import { CLIENT_ERROR_KINDS, clientErrorRoute, type ClientErrorKind } from "./client-error-beacon";
import { supabasePublishableKey, supabaseProjectUrl } from "./supabase-env";

/** Two short strings. Anything longer is not one of ours. */
const MAX_BODY_LENGTH = 512;

export interface ClientErrorReport {
  kind: ClientErrorKind;
  route: string;
}

export interface ClientErrorDeps {
  supabaseUrl?: string | undefined;
  key?: string | undefined;
  fetchImpl?: typeof fetch;
  /** Vercel's own environment; previews and local runs must not count towards the rate. */
  vercelEnv?: string | undefined;
}

/**
 * Reads exactly `{kind, route}` and nothing else: an extra key is a payload this route
 * never produces, and accepting it would make the beacon a place to put text.
 */
export function readClientErrorReport(body: string): ClientErrorReport | null {
  if (body.length === 0 || body.length > MAX_BODY_LENGTH) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return null;
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const keys = Object.keys(parsed);
  if (keys.length !== 2 || !keys.includes("kind") || !keys.includes("route")) return null;
  const { kind, route } = parsed as { kind?: unknown; route?: unknown };
  if (typeof kind !== "string" || !CLIENT_ERROR_KINDS.includes(kind as ClientErrorKind)) {
    return null;
  }
  if (typeof route !== "string") return null;
  // Re-applied rather than trusted: the stored route is always app-shaped, and anything
  // that is not one of this app's pages collapses to `/`.
  return { kind: kind as ClientErrorKind, route: clientErrorRoute(route) };
}

/** A browser beacon is same-origin; anything else would be someone else's noise. */
export function isSameOriginRequest(request: Request): boolean {
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") return false;
  const origin = request.headers.get("origin");
  // Beacons from older browsers and non-browser callers may omit it; the body rules and
  // the database's own caps still apply.
  if (!origin) return true;
  try {
    return new URL(origin).host === new URL(request.url).host;
  } catch {
    return false;
  }
}

/**
 * Writes one aggregate. Per-instance state would reset with every serverless cold start,
 * so the counter has to be the database's; the SQL function caps new counters per minute.
 */
export async function forwardClientError(
  report: ClientErrorReport,
  deps: ClientErrorDeps = {},
): Promise<boolean> {
  const url = deps.supabaseUrl ?? supabaseProjectUrl();
  const key = deps.key ?? supabasePublishableKey();
  if (!url || !key) return false;
  try {
    const response = await (deps.fetchImpl ?? fetch)(`${url}/rest/v1/rpc/record_client_error`, {
      method: "POST",
      headers: {
        apikey: key,
        authorization: `Bearer ${key}`,
        "content-type": "application/json",
        accept: "application/json",
        "cache-control": "no-cache",
      },
      body: JSON.stringify({ p_kind: report.kind, p_route: report.route }),
      redirect: "follow",
    });
    await response.body?.cancel().catch(() => undefined);
    return response.ok;
  } catch {
    return false;
  }
}

let lastWarningAt = 0;

function warnQuietly() {
  // A database outage would otherwise log once per erroring page.
  const now = Date.now();
  if (now - lastWarningAt < 60_000) return;
  lastWarningAt = now;
  console.warn("[client-errors] a beacon could not be recorded");
}

export async function handleClientErrorPost(
  request: Request,
  deps: ClientErrorDeps = {},
): Promise<Response> {
  const headers = { "cache-control": "no-store" };
  const vercelEnv =
    deps.vercelEnv ?? (typeof process === "undefined" ? undefined : process.env["VERCEL_ENV"]);
  // A preview deployment breaks on purpose; counting it would look like production.
  if (vercelEnv && vercelEnv !== "production") return new Response(null, { status: 204, headers });
  if (!isSameOriginRequest(request)) return new Response(null, { status: 403, headers });

  const body = await request.text().catch(() => "");
  const report = readClientErrorReport(body);
  if (!report) return new Response(null, { status: 400, headers });

  if (!(await forwardClientError(report, deps))) warnQuietly();
  // 204 whether or not the row landed: the page must not wait on, or react to, reporting.
  return new Response(null, { status: 204, headers });
}
