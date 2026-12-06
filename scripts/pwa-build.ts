import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import type { Plugin } from "vite";
import {
  PREVIEW_WORKER_MARKER,
  isPreviewBuild,
  writePreviewKillSwitch,
} from "./pwa-preview-worker";

/** Lovable deploys the resolved client directory (currently dist/client), not .output/public. */
export function clientOutputDirectory(config: {
  build: { outDir: string };
  environments?: Record<string, { build?: { outDir?: string } }>;
}) {
  return config.environments?.["client"]?.build?.outDir ?? config.build.outDir;
}

export function inspectPrecache(source: string) {
  const manifest = source.match(/precacheAndRoute\((\[[\s\S]*?\])/);
  const urls = [...(manifest?.[1] ?? "").matchAll(/(?:"url"|url)\s*:\s*["']([^"']+)["']/g)].map(
    (match) => match[1] ?? "",
  );
  for (const required of [/\.js$/, /\.css$/, /(?:^|\/)offline\.html$/, /(?:^|\/)icon-192\.png$/]) {
    if (!urls.some((url) => required.test(url)))
      throw new Error(`Incomplete PWA precache: missing ${required.source}`);
  }
  return urls;
}

export async function verifyPwaOutput(output: string) {
  const source = await readFile(join(output, "sw.js"), "utf8");
  const urls = inspectPrecache(source);
  await Promise.all(urls.map((url) => readFile(join(output, url))));
  return urls.length;
}

/**
 * A production build must never ship the preview kill switch.
 *
 * `isPreviewBuild()` decides the branch, but the branch alone is a decision, not a check:
 * VERCEL_ENV reaching the build as `preview` on a production deployment (or a leftover
 * preview worker in the client output) would publish a `/sw.js` that answers every page
 * normally, leaves `/version.json` untouched and quietly removes the caches offline
 * reopening depends on — and the deploy probe's page checks would all pass. This is the
 * last point before Nitro snapshots the file, so it reads what would actually ship.
 */
async function assertProductionWorker(output: string) {
  const source = await readFile(join(output, "sw.js"), "utf8");
  if (source.includes(PREVIEW_WORKER_MARKER))
    throw new Error(
      "The production build is serving the preview kill switch: /sw.js retires the offline " +
        "worker instead of precaching the app. Check VERCEL_ENV for this build and remove any " +
        "preview worker left in the client output before shipping.",
    );
}

/** The etag Nitro records for a public asset: byte length in hex, then a short SHA-1. */
export function publicAssetEtag(source: Buffer | string) {
  const bytes = typeof source === "string" ? Buffer.from(source) : source;
  const hash = createHash("sha1").update(bytes).digest("base64").slice(0, 27);
  return `"${bytes.byteLength.toString(16)}-${hash}"`;
}

/**
 * Nitro inlines a snapshot of the public directory into the server bundle while building it:
 * every entry records the file's size and etag at that moment, and a request is answered with
 * the recorded size even though the bytes are read from disk. A worker generated after the
 * snapshot is therefore served truncated — it imports a Workbox file that no longer exists
 * and never evaluates. Returns null when the build has no node server bundle to compare.
 */
export async function assertServerBundleHasCurrentWorker(clientOutput: string) {
  const worker = await readFile(join(clientOutput, "sw.js"));
  let bundle: string;
  try {
    bundle = await readFile(join(dirname(clientOutput), "server/index.mjs"), "utf8");
  } catch {
    return null;
  }
  const entry = bundle.match(/"\/sw\.js":\s*\{([\s\S]*?)\n\t\}/)?.[1];
  if (!entry) return null;
  const recordedSize = Number(entry.match(/"size":\s*(\d+)/)?.[1]);
  const recordedEtag = entry
    .match(/"etag":\s*"((?:[^"\\]|\\.)*)"/)?.[1]
    ?.replace(/\\"/g, '"')
    .replace(/\\\\/g, "\\");
  const actualEtag = publicAssetEtag(worker);
  if (recordedSize !== worker.byteLength || recordedEtag !== actualEtag)
    throw new Error(
      `The server bundle carries a stale service worker: /sw.js is recorded as ` +
        `${recordedSize} bytes (${recordedEtag}) but the file is ${worker.byteLength} bytes ` +
        `(${actualEtag}). Nitro snapshotted the public directory before the worker was generated.`,
    );
  return { size: recordedSize, etag: actualEtag };
}

/**
 * Generate the worker once the client output is complete, but *before* Nitro snapshots the
 * public directory into the server bundle. Nitro builds its public-asset manifest lazily while
 * bundling its own environment, so this hooks that environment's start rather than the end of
 * the whole build: generating afterwards leaves the server answering `/sw.js` with the shorter
 * first-pass worker while the real file on disk is already the final one.
 */
export function finalizePwa(): Plugin {
  let clientOutput: string | undefined;
  let generateSW: (() => Promise<unknown>) | undefined;

  return {
    name: "verify-final-pwa-output",
    apply: "build",
    enforce: "post",
    // One instance across the client, SSR and nitro environments this config builds.
    sharedDuringBuild: true,
    configResolved(config) {
      clientOutput = resolve(config.root, clientOutputDirectory(config));
      const api = config.plugins.find((plugin) => plugin.name === "vite-plugin-pwa")?.api as
        { generateSW?: () => Promise<unknown> } | undefined;
      generateSW = api?.generateSW?.bind(api);
    },
    applyToEnvironment: (environment) => environment.name === "nitro",
    async buildStart() {
      if (!clientOutput || !generateSW) throw new Error("PWA generation API is unavailable");
      await generateSW();
      const count = await verifyPwaOutput(clientOutput);
      console.info(`[PWA verified] ${count} precached files exist before the server bundles them`);
    },
    buildApp: {
      order: "post",
      async handler() {
        if (!clientOutput) return;
        // Last, so nothing in the build can put the generated worker back afterwards.
        if (isPreviewBuild()) {
          await writePreviewKillSwitch(clientOutput);
          console.info("[PWA preview] /sw.js retires the offline worker");
          return;
        }
        await assertProductionWorker(clientOutput);
        // Fails the build if the worker and the snapshot a local production server would use differ.
        const served = await assertServerBundleHasCurrentWorker(clientOutput);
        if (served)
          console.info(
            `[PWA served] the server bundle carries the current worker (${served.size} bytes)`,
          );
      },
    },
  };
}
