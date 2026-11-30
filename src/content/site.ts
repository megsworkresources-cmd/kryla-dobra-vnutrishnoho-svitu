import { ORDER } from "./sequence";
import { absoluteUrl } from "./site-url";

/** Grown-up pages are for signed-in caregivers, so search engines are kept out of them. */
export const PRIVATE_PATHS = ["/parents", "/shared-garden", "/caregiver-login", "/reset-password"];

export const isPublicPath = (path: string) =>
  !PRIVATE_PATHS.some((p) => path === p || path.startsWith(`${p}/`));

/** Every child- and family-facing page, in the same order as the app's own path. */
export const PUBLIC_PATHS: string[] = [...new Set(ORDER.map((stop) => stop.to))].filter(
  isPublicPath,
);

/** XML for /sitemap.xml: absolute, unique, no private pages, no priorities to guess. */
export function sitemapXml(paths: string[] = PUBLIC_PATHS): string {
  const urls = paths.map((path) => `  <url><loc>${absoluteUrl(path)}</loc></url>`).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls}
</urlset>
`;
}

/** A plain, cacheable response: the sitemap rarely changes and search engines re-read it. */
export function sitemapResponse(): Response {
  return new Response(sitemapXml(), {
    headers: {
      "content-type": "application/xml; charset=utf-8",
      "cache-control": "public, max-age=3600",
    },
  });
}

/**
 * robots.txt is generated rather than kept in public/ so its sitemap line follows the
 * same SITE_URL as the canonical links and the sitemap itself. A published host is
 * never typed here, so choosing the launch domain stays a single build value.
 */
export function robotsTxt(): string {
  const disallow = PRIVATE_PATHS.map((path) => `Disallow: ${path}`).join("\n");
  return `User-agent: *\nAllow: /\n${disallow}\n\nSitemap: ${absoluteUrl("/sitemap.xml")}\n`;
}

export function robotsResponse(): Response {
  return new Response(robotsTxt(), {
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "public, max-age=3600",
    },
  });
}
