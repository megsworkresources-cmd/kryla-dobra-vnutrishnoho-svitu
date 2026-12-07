import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { pwaWorkboxOptions, syncPublicPwaGlobs } from "../../scripts/pwa-workbox";
import { canCacheNavigation } from "@/lib/pwa-policy";

describe("shared production and browser-harness worker policy", () => {
  it("uses NetworkFirst with the prepared offline fallback for public navigations", () => {
    const policy = pwaWorkboxOptions();
    expect(policy.navigateFallback).toBeNull();
    expect(policy.runtimeCaching?.[0]?.handler).toBe("NetworkFirst");
    expect(policy.runtimeCaching?.[0]?.options?.precacheFallback?.fallbackURL).toBe(
      "/offline.html",
    );
    expect(policy.globPatterns).toContain("offline.html");
    expect(policy.globPatterns?.some((p) => p.includes("html") && p !== "offline.html")).toBe(
      false,
    );
  });
  it("takes over an open app and bounds cached HTML, so a deploy replaces the old stylesheet", () => {
    const policy = pwaWorkboxOptions();
    // An installed phone app must not keep the previous worker (and its CSS) in control.
    expect(policy.skipWaiting).toBe(true);
    expect(policy.clientsClaim).toBe(true);
    // Cached HTML names one build's stylesheet, so it may not be kept indefinitely.
    const maxAgeSeconds = policy.runtimeCaching?.[0]?.options?.expiration?.maxAgeSeconds;
    expect(typeof maxAgeSeconds).toBe("number");
    expect(maxAgeSeconds).toBeGreaterThan(0);
  });
  it("never caches private, account or OAuth navigation paths", () => {
    const matcher = pwaWorkboxOptions().runtimeCaching?.[0]?.urlPattern;
    expect(matcher).toBe(canCacheNavigation);
    for (const path of [
      "/parents",
      "/shared-garden",
      "/caregiver-login",
      "/reset-password",
      "/auth/confirm",
      "/~oauth/authorize",
      "/.lovable/oauth/consent",
      "/api/public/mcp",
    ]) {
      expect(
        canCacheNavigation({
          request: { mode: "cors" },
          url: new URL(`https://test.example${path}`),
        }),
      ).toBe(false);
      expect(
        canCacheNavigation({
          request: { mode: "navigate" },
          url: new URL(`https://test.example${path}`),
        }),
      ).toBe(false);
    }
    expect(
      canCacheNavigation({
        request: { mode: "navigate" },
        url: new URL("https://test.example/games"),
      }),
    ).toBe(true);
  });
});

describe("public files Nitro publishes after the client build", () => {
  it("scans for each public file only once it exists, and restores both when the pass ships", async () => {
    const directory = await mkdtemp(join(tmpdir(), "pwa-public-"));
    try {
      const workbox = { globDirectory: directory, globPatterns: pwaWorkboxOptions().globPatterns };

      // The client and SSR passes run before Nitro copies public/ into the output.
      syncPublicPwaGlobs(workbox);
      expect(workbox.globPatterns).not.toContain("offline.html");
      expect(workbox.globPatterns).not.toContain("manifest.webmanifest");
      expect(workbox.globPatterns).toContain("**/*.{js,css,png,jpg,jpeg,webp,svg,woff2,mp3}");

      await writeFile(join(directory, "offline.html"), "<!doctype html><title>offline</title>");
      syncPublicPwaGlobs(workbox);
      expect(workbox.globPatterns).toContain("offline.html");
      expect(workbox.globPatterns).not.toContain("manifest.webmanifest");

      await writeFile(join(directory, "manifest.webmanifest"), "{}");
      syncPublicPwaGlobs(workbox);
      expect(workbox.globPatterns).toEqual(pwaWorkboxOptions().globPatterns);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
