import { afterEach, describe, expect, it } from "vitest";
import { canCacheNavigation } from "@/lib/pwa-policy";
import {
  clientOutputDirectory,
  finalizePwa,
  inspectPrecache,
  verifyPwaOutput,
} from "../../scripts/pwa-build";
import { previewKillSwitchWorker } from "../../scripts/pwa-preview-worker";
import { mkdtemp, mkdir, readFile, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

describe("PWA build output", () => {
  it("uses the deployed client directory rather than the nonexistent .output/public", () => {
    expect(
      clientOutputDirectory({
        build: { outDir: "dist" },
        environments: { client: { build: { outDir: "dist/client" } } },
      }),
    ).toBe("dist/client");
    expect(clientOutputDirectory({ build: { outDir: "custom-client" } })).toBe("custom-client");
  });
  it("verifies install icons beside the worker in the actual client output", async () => {
    const root = await mkdtemp(join(tmpdir(), "pwa-output-"));
    const output = join(root, "dist/client");
    try {
      await mkdir(join(output, "assets"), { recursive: true });
      await writeFile(
        join(output, "sw.js"),
        'x.precacheAndRoute([{url:"assets/app.js",revision:null},{url:"assets/app.css",revision:null},{url:"offline.html",revision:"1"},{url:"manifest.webmanifest",revision:"1"},{url:"icon-192.png",revision:"1"}])',
      );
      for (const file of [
        "assets/app.js",
        "assets/app.css",
        "offline.html",
        "manifest.webmanifest",
        "icon-192.png",
      ])
        await writeFile(join(output, file), "test-asset");
      expect(await verifyPwaOutput(output)).toBe(5);
      await rm(join(output, "icon-192.png"));
      await expect(verifyPwaOutput(output)).rejects.toMatchObject({ code: "ENOENT" });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
  it("rejects the original empty precache and icon-only output", () => {
    expect(() => inspectPrecache("x.precacheAndRoute([])")).toThrow("Incomplete PWA precache");
    expect(() =>
      inspectPrecache('x.precacheAndRoute([{url:"icon-192.png",revision:"1"}])'),
    ).toThrow("Incomplete PWA precache");
  });
  it("requires executable assets, styles, icons, an offline fallback and the manifest", () => {
    expect(
      inspectPrecache(
        'x.precacheAndRoute([{url:"assets/app.js",revision:null},{url:"assets/app.css",revision:null},{url:"offline.html",revision:"1"},{url:"manifest.webmanifest",revision:"1"},{url:"icon-192.png",revision:"1"}])',
      ),
    ).toHaveLength(5);
  });
  it("rejects an offline fallback without the web app manifest", () => {
    // The deploy check and probe require both files, so the build must not ship without either.
    expect(() =>
      inspectPrecache(
        'x.precacheAndRoute([{url:"assets/app.js",revision:null},{url:"assets/app.css",revision:null},{url:"offline.html",revision:"1"},{url:"icon-192.png",revision:"1"}])',
      ),
    ).toThrow(/Incomplete PWA precache: missing .*manifest/);
  });
  it("never runtime-caches accounts, caregiver data, APIs or OAuth", () => {
    for (const pathname of [
      "/parents",
      "/shared-garden",
      "/caregiver-login",
      "/reset-password",
      "/auth/confirm",
      "/~oauth",
      "/.lovable/oauth/consent",
      "/api/public/mcp",
    ]) {
      expect(canCacheNavigation({ request: { mode: "navigate" }, url: { pathname } })).toBe(false);
    }
    expect(
      canCacheNavigation({ request: { mode: "navigate" }, url: { pathname: "/garden" } }),
    ).toBe(true);
    expect(
      canCacheNavigation({ request: { mode: "cors" }, url: { pathname: "/assets/app.js" } }),
    ).toBe(false);
  });
  it("navigation matcher is self-contained when Workbox serializes it", () => {
    const copied = new Function(
      `return (${canCacheNavigation.toString()})`,
    )() as typeof canCacheNavigation;
    expect(copied({ request: { mode: "navigate" }, url: { pathname: "/garden" } })).toBe(true);
    expect(copied({ request: { mode: "navigate" }, url: { pathname: "/parents" } })).toBe(false);
  });
});

/**
 * generateSW() rewrites /sw.js in buildStart, so the post-build handler is the only place
 * that can decide its final contents. These drive that handler rather than a copy of its
 * rule: a production build must leave the generated worker alone, a preview build must
 * replace it.
 */
describe("the worker a production build finishes with", () => {
  const original = process.env["VERCEL_ENV"];

  afterEach(() => {
    if (original === undefined) delete process.env["VERCEL_ENV"];
    else process.env["VERCEL_ENV"] = original;
  });

  const outputWith = async (worker: string) => {
    const root = await mkdtemp(join(tmpdir(), "pwa-production-build-"));
    const output = join(root, "dist/client");
    await mkdir(output, { recursive: true });
    await writeFile(join(output, "sw.js"), worker);
    return { root, output };
  };

  const finishBuild = async (root: string) => {
    const plugin = finalizePwa() as unknown as {
      configResolved(config: unknown): void;
      buildApp: { handler(): Promise<void> };
    };
    plugin.configResolved({ root, build: { outDir: "dist/client" }, plugins: [] });
    await plugin.buildApp.handler();
  };

  it("never writes the kill switch into a production build", async () => {
    process.env["VERCEL_ENV"] = "production";
    const worker = 'self.precacheAndRoute([{url:"offline.html",revision:"1"}])';
    const { root, output } = await outputWith(worker);
    try {
      await expect(finishBuild(root)).resolves.toBeUndefined();
      const shipped = await readFile(join(output, "sw.js"), "utf8");
      expect(shipped).toBe(worker);
      expect(shipped).not.toContain("Preview deployment: retire");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("replaces the generated worker only on a preview deployment", async () => {
    process.env["VERCEL_ENV"] = "preview";
    const { root, output } = await outputWith("self.precacheAndRoute([])");
    try {
      await expect(finishBuild(root)).resolves.toBeUndefined();
      expect(await readFile(join(output, "sw.js"), "utf8")).toBe(previewKillSwitchWorker());
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
