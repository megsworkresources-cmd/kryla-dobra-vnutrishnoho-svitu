import { SITE_URL } from "../content/site-url";

// The only place the offline worker is registered. It never runs in dev, inside the
// editor preview, or on a preview deployment, so previews stay fresh.
const PREVIEW_LABEL = /^(?:id-preview|preview)(?:-[a-z0-9]+)?--.+$/;
const LOVABLE_HOSTS = [".lovable.app", ".gpt-eng.com", ".gptengineer.run"];

/**
 * Null when the configured site URL cannot be parsed: this runs at import, so a throw
 * would blank the app. Without a host nothing matches production and every preview
 * still refuses the worker.
 */
function publishedHost(): string | null {
  try {
    return new URL(SITE_URL).hostname.toLowerCase();
  } catch {
    return null;
  }
}

const PUBLISHED_HOST = publishedHost();

/**
 * Hosts where a built-looking document is really a preview, so app features that belong to
 * a real deployment (the offline worker, the error beacon) must stay quiet.
 */
export function isPreviewDeployment(hostname: string): boolean {
  const host = hostname.toLowerCase();
  // A Vercel preview — its deployment URL, branch alias or team alias — is a sibling of
  // the project's own *.vercel.app host. Only that published host is production; on any
  // other one a worker left by an earlier visit keeps serving that preview's old build.
  if (host !== PUBLISHED_HOST && host.endsWith(".vercel.app")) return true;
  const label = host.split(".")[0] ?? "";
  if (LOVABLE_HOSTS.some((d) => host.endsWith(d))) {
    if (PREVIEW_LABEL.test(label)) return true;
    if (/^project--[^.]+-dev$/.test(label)) return true;
  }
  for (const d of ["lovableproject.com", "lovableproject-dev.com", "beta.lovable.dev"]) {
    if (host === d || host.endsWith(`.${d}`)) return true;
  }
  return false;
}

function refused(): boolean {
  if (!import.meta.env.PROD) return true;
  try {
    if (window.self !== window.top) return true;
  } catch {
    return true;
  }
  if (isPreviewDeployment(window.location.hostname)) return true;
  if (new URLSearchParams(window.location.search).get("sw") === "off") return true;
  return false;
}

async function unregisterAppWorker() {
  const regs = await navigator.serviceWorker.getRegistrations();
  await Promise.allSettled(
    regs
      .filter((r) => (r.active ?? r.waiting ?? r.installing)?.scriptURL.endsWith("/sw.js"))
      .map((r) => r.unregister()),
  );
}

/**
 * A new worker claims this page as soon as it activates (`clientsClaim`), which fires
 * `controllerchange`. Reload exactly once then, so the open tab switches to the new
 * build's HTML and stylesheet instead of keeping the previous deploy's CSS applied until
 * the app is closed and reopened. A first install has no older build to replace, so it
 * must not reload the page it just loaded.
 */
export function createTakeoverReloader({
  hadController,
  reload,
}: {
  hadController: boolean;
  reload: () => void;
}): () => boolean {
  let reloaded = false;
  return () => {
    if (!hadController || reloaded) return false;
    reloaded = true;
    reload();
    return true;
  };
}

export function registerOfflineApp() {
  if (typeof window === "undefined" || !("serviceWorker" in navigator)) return;
  if (refused()) {
    void unregisterAppWorker();
    return;
  }
  navigator.serviceWorker.addEventListener(
    "controllerchange",
    createTakeoverReloader({
      hadController: Boolean(navigator.serviceWorker.controller),
      reload: () => window.location.reload(),
    }),
  );
  void navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => undefined);
}
