/**
 * Where the app is published. Absolute links (sharing cards, sitemap) need it, so a
 * build can override it with VITE_SITE_URL and the production host is the default.
 * Kept in its own module so browser-safe content can import it without cycles.
 */
export const SITE_URL = (
  import.meta.env?.["VITE_SITE_URL"] || "https://kryla-dobra-vnutrishnoho-svitu.vercel.app"
).replace(/\/+$/, "");

export const absoluteUrl = (path: string) => `${SITE_URL}${path === "/" ? "/" : path}`;

/**
 * Self-referencing canonical for a page. The router pathname is used as-is: it already
 * excludes the query string, and absoluteUrl keeps it on the published host.
 */
export const canonicalHref = (pathname: string) => absoluteUrl(pathname || "/");
