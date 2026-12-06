import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  isPreviewBuild,
  previewKillSwitchWorker,
  writePreviewKillSwitch,
} from "../../scripts/pwa-preview-worker";

describe("the worker a preview deployment serves", () => {
  it("retires the registration and every cache instead of precaching anything", () => {
    const source = previewKillSwitchWorker();
    expect(source).toContain("self.skipWaiting()");
    expect(source).toContain("self.clients.claim()");
    expect(source).toContain("caches.keys()");
    expect(source).toContain("caches.delete(key)");
    expect(source).toContain("self.registration.unregister()");
    expect(source).toContain('url.searchParams.set("sw-retired", "1")');
    expect(source).toContain("page.navigate(url.href)");
    // A precache or a fetch handler would keep serving an old build from the cache.
    expect(source).not.toContain("precacheAndRoute");
    expect(source).not.toContain('addEventListener("fetch"');
  });

  it("is written as /sw.js, the URL the browser checks for an update", async () => {
    const directory = await mkdtemp(join(tmpdir(), "pwa-preview-worker-"));
    await writePreviewKillSwitch(directory);
    expect(await readFile(join(directory, "sw.js"), "utf8")).toBe(previewKillSwitchWorker());
  });

  it("applies to Vercel preview builds only, so production keeps its worker", () => {
    expect(isPreviewBuild({ VERCEL_ENV: "preview" })).toBe(true);
    expect(isPreviewBuild({ VERCEL_ENV: "production" })).toBe(false);
    expect(isPreviewBuild({ VERCEL_ENV: "development" })).toBe(false);
    expect(isPreviewBuild({})).toBe(false);
  });
});
