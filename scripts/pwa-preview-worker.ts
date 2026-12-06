import { writeFile } from "node:fs/promises";
import { join } from "node:path";

/**
 * The first line of the preview worker, and the string a production build refuses to serve:
 * the two branches of `finalizePwa()` must never cross, because this worker answers every
 * page and `/version.json` normally while deleting the caches offline reopening depends on.
 */
export const PREVIEW_WORKER_MARKER =
  "Preview deployment: retire the offline worker an earlier build registered here.";

/**
 * Preview deployments must not keep an offline worker. The page itself stops registering
 * one there, but a worker an earlier build left on that origin keeps serving its cached
 * document, which runs the old code and registers again — so the stale build survives
 * reloads until someone clears the site by hand.
 *
 * This replaces `/sw.js` on preview deployments: the browser's next update check finds
 * it, it claims the page, deletes every cache, unregisters the registration it runs under
 * and reloads the tabs it controlled, which then load from the network. It registers no
 * fetch handler, so nothing is answered from a cache while it is in charge.
 */
export function previewKillSwitchWorker(): string {
  return `// ${PREVIEW_WORKER_MARKER}
self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      await self.clients.claim();
      const keys = await caches.keys();
      await Promise.all(keys.map((key) => caches.delete(key)));
      const pages = await self.clients.matchAll({ type: "window" });
      await self.registration.unregister();
      for (const page of pages) {
        const url = new URL(page.url);
        // A page that registers the worker again after this activation would otherwise
        // bounce forever. The marker survives the reload, so one bounce is the most a
        // visitor gets; the retired worker stays unregistered either way.
        if (url.searchParams.has("sw-retired")) continue;
        url.searchParams.set("sw-retired", "1");
        page.navigate(url.href).catch(() => undefined);
      }
    })(),
  );
});
`;
}

/** Vercel builds a pull request's preview with VERCEL_ENV=preview and production with "production". */
export function isPreviewBuild(env: NodeJS.ProcessEnv = process.env): boolean {
  return env["VERCEL_ENV"] === "preview";
}

/** Writes the kill switch as the preview deployment's /sw.js. */
export async function writePreviewKillSwitch(directory: string): Promise<void> {
  await writeFile(join(directory, "sw.js"), previewKillSwitchWorker());
}
