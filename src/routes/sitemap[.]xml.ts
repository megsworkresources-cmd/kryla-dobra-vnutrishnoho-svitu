import { createFileRoute } from "@tanstack/react-router";
import { sitemapResponse } from "@/content/site";

export const Route = createFileRoute("/sitemap.xml")({
  server: {
    handlers: {
      GET: () => sitemapResponse(),
    },
  },
});
