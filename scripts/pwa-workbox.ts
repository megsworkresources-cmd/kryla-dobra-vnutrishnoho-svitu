import { existsSync } from "node:fs";
import { join } from "node:path";
import type { VitePWAOptions } from "vite-plugin-pwa";
import { canCacheNavigation } from "../src/lib/pwa-policy";

/** Public files Nitro copies into the client output only after the client and SSR builds end. */
const PUBLIC_FILE_GLOBS = ["offline.html", "manifest.webmanifest"];

/** The production worker and standalone acceptance harness use identical caching behavior. */
export function pwaWorkboxOptions(): NonNullable<VitePWAOptions["workbox"]> {
  return {
    // Take over as soon as a new build installs. Without this the previous worker keeps
    // controlling an installed phone app, and because a client-side route change never
    // refetches the document, the old stylesheet stays applied until the app is killed —
    // which reads as "the deploy did not ship". `pwa-register.ts` reloads the open page
    // once on takeover so the new HTML and its stylesheet are the ones on screen.
    skipWaiting: true,
    clientsClaim: true,
    globPatterns: ["**/*.{js,css,png,jpg,jpeg,webp,svg,woff2,mp3}", ...PUBLIC_FILE_GLOBS],
    maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
    navigateFallback: null,
    cleanupOutdatedCaches: true,
    runtimeCaching: [
      {
        urlPattern: canCacheNavigation,
        handler: "NetworkFirst",
        options: {
          cacheName: "pages",
          networkTimeoutSeconds: 4,
          // Cached HTML names the stylesheet of the build that wrote it, so it must not be
          // kept forever: after the timeout the phone would render the previous deploy's
          // CSS. Same window as cached media, and a fresh copy replaces it on any online load.
          expiration: { maxEntries: 60, maxAgeSeconds: 60 * 60 * 24 * 30 },
          precacheFallback: { fallbackURL: "/offline.html" },
        },
      },
      {
        urlPattern: ({ url, sameOrigin }) =>
          sameOrigin &&
          (url.pathname.startsWith("/__l5e/assets-v1/") ||
            url.pathname.startsWith("/assets/") ||
            url.pathname.startsWith("/audio/") ||
            url.pathname.startsWith("/media/")),
        handler: "CacheFirst",
        options: {
          cacheName: "media",
          expiration: { maxEntries: 120, maxAgeSeconds: 60 * 60 * 24 * 30 },
          rangeRequests: true,
          cacheableResponse: { statuses: [0, 200] },
        },
      },
    ],
  };
}

/**
 * Called by vite-plugin-pwa before every generateSW(). The client and SSR passes run before Nitro
 * copies `public/` into the client output, and a glob that matches nothing only makes Workbox
 * warn, so those passes must not ask for files that cannot be there yet. The pass that ships runs
 * after the copy, when both exist. Always starting from the full policy restores them then, and
 * verifyPwaOutput() still fails the build if the shipped worker has no offline.html or
 * manifest.webmanifest, the two files the deploy check and probe require it to precache.
 */
export function syncPublicPwaGlobs(workbox?: {
  globDirectory?: string;
  globPatterns?: string[] | undefined;
}) {
  if (!workbox?.globDirectory) return;
  const directory = workbox.globDirectory;
  workbox.globPatterns = pwaWorkboxOptions().globPatterns?.filter(
    (pattern) => !PUBLIC_FILE_GLOBS.includes(pattern) || existsSync(join(directory, pattern)),
  );
}
