import type { Lang } from "./store";

/**
 * The language the child picked, kept in a cookie as well as the device store.
 *
 * The device store lives in localStorage, which the server cannot read, so the first
 * HTML was always Ukrainian and a saved English choice only appeared after hydration.
 * A cookie travels with the request, so the same page is rendered in the language the
 * child reads on the very first paint. localStorage stays the source of truth for the
 * app; the cookie only carries the choice to the server.
 *
 * This module has no server-only imports: `src/start.ts`, which only runs on the
 * server, hands it the request's cookie header (see `setServerCookieSource`).
 */
const COOKIE = "lang";
const COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

function parse(cookie: string | undefined | null): Lang | undefined {
  const match = (cookie ?? "").match(/(?:^|;\s*)lang=(en|uk)(?:;|$)/);
  const value = match?.[1];
  return value === "en" || value === "uk" ? value : undefined;
}

let serverCookie: (() => string | undefined) | undefined;

/** Called once by the server entry, which is the only place a request is reachable. */
export function setServerCookieSource(read: () => string | undefined) {
  serverCookie = read;
}

function requestCookie(): string | undefined {
  if (!serverCookie) return undefined;
  try {
    return serverCookie();
  } catch {
    // Rendering outside a request (a build step): no choice to honour.
    return undefined;
  }
}

/**
 * The language this document was served in: the cookie during hydration and on the
 * server, so the client's first render matches the HTML it is hydrating.
 */
export function initialLang(): Lang | undefined {
  if (typeof document !== "undefined") return parse(document.cookie);
  return parse(requestCookie());
}

/** Server only: the language of the request being rendered right now. */
export function requestLang(): Lang | undefined {
  if (typeof document !== "undefined") return undefined;
  return parse(requestCookie());
}

/** Remember the choice for the next request, so the server can render it directly. */
export function rememberLang(lang: Lang) {
  if (typeof document === "undefined") return;
  document.cookie = `${COOKIE}=${lang}; path=/; max-age=${COOKIE_MAX_AGE}; samesite=lax`;
}
