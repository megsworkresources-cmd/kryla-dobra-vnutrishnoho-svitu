/**
 * Reports the two failures a 200 answer hides.
 *
 * The deploy probe renders pages on the server, so it only settles `broken` when SSR
 * itself fails. A chunk that 404s after a deploy, or a React tree that throws while
 * hydrating, still answers 200 with the shell and a crash screen inside it: invisible to
 * UptimeRobot, to `/health.json` and to the probe. Only the page can see that, so the
 * page says it.
 *
 * What leaves the device is one of two fixed kinds and a route pattern. Never the error
 * message, never the stack, never the URL with its query string, never anything a child
 * typed: `clientErrorRoute` reduces the route to a router pattern (`/clouds/$id`) or a
 * single lowercase page segment, and the server re-validates the same rule before it
 * writes. A route this app does not define is reported as `/`.
 */
import { isPreviewDeployment } from "./pwa-register";

export const CLIENT_ERROR_BEACON_PATH = "/client-errors";
export const CLIENT_ERROR_KINDS = ["chunk", "render"] as const;
export type ClientErrorKind = (typeof CLIENT_ERROR_KINDS)[number];

/** A router pattern or a one-segment page path: lowercase, no query, no free text. */
const ROUTE_PATTERN = /^\/[a-z0-9$/_.-]{0,64}$/;
const PAGE_SEGMENT = /^[a-z][a-z0-9-]{0,30}$/;

/**
 * A nested path is only safe when it is a router pattern: `/clouds/$id` is the same for
 * every child on that page, while `/clouds/abc` names one of them.
 */
function isRouterPattern(route: string): boolean {
  return route.split("/").filter(Boolean).length <= 1 || route.includes("$");
}

/**
 * The only route text the beacon will send.
 *
 * A router pattern is already identical for every child who sees that page, so it is
 * safe as it is. Anything else — a resolved `/clouds/abc`, a Cyrillic segment, a query
 * someone typed — is reduced to its first segment, and kept only when that segment looks
 * like a page this app ships.
 */
export function clientErrorRoute(route: string | null | undefined, pathname = "/"): string {
  const candidate = (route ?? "").trim();
  if (ROUTE_PATTERN.test(candidate) && isRouterPattern(candidate)) return candidate;
  const first = pathname.split("/").filter(Boolean)[0] ?? "";
  return PAGE_SEGMENT.test(first) ? `/${first}` : "/";
}

/** A real build, a top-level page, and not a host that is really an editor preview. */
function reportingEnabled(): boolean {
  if (!import.meta.env.PROD || typeof window === "undefined") return false;
  try {
    if (window.self !== window.top) return false;
  } catch {
    return false;
  }
  return !isPreviewDeployment(window.location.hostname);
}

type Send = (body: string) => void;

export interface ClientErrorReporter {
  (kind: ClientErrorKind, route?: string | null): boolean;
}

/**
 * At most one report per kind and route per page load, and never more than `limit`, so a
 * render loop or a repeating chunk failure cannot turn one broken tab into a flood. A
 * fresh load starts the count again — that is the point: the rate is what alerts.
 */
export function createClientErrorReporter({
  send,
  enabled,
  limit = 4,
}: {
  send: Send;
  enabled: boolean;
  limit?: number;
}): ClientErrorReporter {
  const seen = new Set<string>();
  let total = 0;
  return (kind, route) => {
    if (!enabled || total >= limit) return false;
    const pathname = typeof window === "undefined" ? "/" : window.location.pathname;
    const path = clientErrorRoute(route, pathname);
    const key = `${kind}:${path}`;
    if (seen.has(key)) return false;
    seen.add(key);
    total += 1;
    // Exactly two keys, built here: nothing else can travel with a report.
    send(JSON.stringify({ kind, route: path }));
    return true;
  };
}

function sendBeaconBody(body: string) {
  try {
    if (
      typeof navigator !== "undefined" &&
      navigator.sendBeacon?.(CLIENT_ERROR_BEACON_PATH, body)
    ) {
      return;
    }
  } catch {
    /* a blocked beacon falls through to fetch */
  }
  try {
    void fetch(CLIENT_ERROR_BEACON_PATH, {
      method: "POST",
      body,
      headers: { "content-type": "application/json" },
      keepalive: true,
    }).catch(() => undefined);
  } catch {
    /* reporting must never throw into the page */
  }
}

export const reportClientError = createClientErrorReporter({
  send: sendBeaconBody,
  enabled: reportingEnabled(),
});

/**
 * The inline head script that runs before any module exists.
 *
 * A chunk that fails to load means the app never mounts, so a beacon installed from
 * React would never install: this has to be in the document itself. It reports first,
 * then reloads once — a new deploy replaces the chunk the old document is asking for —
 * and a reload within ten seconds is ignored so a broken deploy cannot loop.
 *
 * The function returns one fixed string and builds no code: the endpoint is read from the
 * `data-beacon` attribute on the element that runs it, which `__root.tsx` omits in dev,
 * where a stale chunk is HMR rather than an incident.
 */
export function chunkRecoveryScript(): string {
  return `(function(){var e=document.currentScript;var p=e?e.getAttribute('data-beacon')||'':'';var k='tm-chunk-reload';var n=0;function route(){try{var s=location.pathname.split('/')[1]||'';return /^[a-z][a-z0-9-]{0,30}$/.test(s)?'/'+s:'/'}catch(e){return '/'}}function chunk(){try{if(!p||n>2||!navigator.sendBeacon)return;n++;navigator.sendBeacon(p,JSON.stringify({kind:'chunk',route:route()}))}catch(e){}}function r(){try{var t=+sessionStorage.getItem(k)||0;if(Date.now()-t<10000)return;sessionStorage.setItem(k,String(Date.now()))}catch(e){}try{location.reload()}catch(e){}}window.addEventListener('vite:preloadError',function(e){e.preventDefault();chunk();r()});window.addEventListener('unhandledrejection',function(e){var m=String(e.reason&&e.reason.message||e.reason||'');if(/Importing a module script failed|Failed to fetch dynamically imported module|error loading dynamically imported module/i.test(m)){chunk();r()}});window.addEventListener('error',function(e){var t=e.target;if(t&&t.tagName==='SCRIPT'&&t.type==='module'){chunk();r()}},true)})();`;
}
