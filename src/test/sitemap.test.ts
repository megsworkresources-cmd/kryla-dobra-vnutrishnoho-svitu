import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PUBLIC_PATHS, PRIVATE_PATHS, robotsTxt, sitemapXml } from "@/content/site";
import { absoluteUrl, canonicalHref, SITE_URL } from "@/content/site-url";
import { pageHead } from "@/content/journeys";

describe("sitemap", () => {
  it("lists every child and family page once, as absolute urls", () => {
    expect(PUBLIC_PATHS.length).toBeGreaterThan(50);
    expect(new Set(PUBLIC_PATHS).size).toBe(PUBLIC_PATHS.length);
    for (const path of PUBLIC_PATHS) {
      expect(path.startsWith("/")).toBe(true);
      expect(absoluteUrl(path).startsWith(`${SITE_URL}/`)).toBe(true);
    }
    expect(PUBLIC_PATHS).toContain("/");
    expect(PUBLIC_PATHS).toContain("/story");
    expect(PUBLIC_PATHS).toContain("/garden");
  });

  it("never publishes grown-up account pages", () => {
    for (const path of PRIVATE_PATHS) {
      expect(PUBLIC_PATHS).not.toContain(path);
      expect(sitemapXml()).not.toContain(`<loc>${absoluteUrl(path)}</loc>`);
    }
  });

  it("is a valid urlset document", () => {
    const xml = sitemapXml();
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
    expect(xml).toContain('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">');
    expect(xml.trimEnd().endsWith("</urlset>")).toBe(true);
    expect(xml.match(/<url>/g)?.length).toBe(PUBLIC_PATHS.length);
  });

  it("is advertised to crawlers and keeps caregiver pages out", () => {
    const robots = robotsTxt();
    expect(robots).toContain(`Sitemap: ${SITE_URL}/sitemap.xml`);
    for (const path of PRIVATE_PATHS) {
      expect(robots).toContain(`Disallow: ${path}`);
    }
    expect(robots).toMatch(/^User-agent: \*\nAllow: \/\n/);
  });

  it("is served by the app, never a static file that hardcodes its own host", () => {
    // A public/robots.txt is served instead of the route, so its Sitemap line would
    // stop following SITE_URL without any other test noticing.
    expect(existsSync("public/robots.txt")).toBe(false);
  });
});

describe("canonical", () => {
  it("points every page at its own absolute address on the published host", () => {
    expect(canonicalHref("/")).toBe(`${SITE_URL}/`);
    expect(canonicalHref("/world")).toBe(`${SITE_URL}/world`);
    for (const path of PUBLIC_PATHS) {
      expect(canonicalHref(path)).toBe(absoluteUrl(path));
    }
  });

  it("stays self-referencing on a page deeper than the sitemap", () => {
    expect(canonicalHref("/story/olive")).toBe(`${SITE_URL}/story/olive`);
  });
});

describe("sharing card", () => {
  it("carries an absolute image so social previews render", () => {
    const meta = pageHead("Казка для мене", "Опис").meta as {
      property?: string;
      name?: string;
      content?: string;
    }[];
    const image = meta.find((m) => m.property === "og:image")?.content;
    expect(image).toBe(`${SITE_URL}/og.jpg`);
    expect(meta.find((m) => m.name === "twitter:image")?.content).toBe(image);
    expect(meta.find((m) => m.property === "og:image:alt")?.content).toBeTruthy();
  });
});
