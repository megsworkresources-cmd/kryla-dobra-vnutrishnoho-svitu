import { createFileRoute } from "@tanstack/react-router";
import { healthReport } from "@/lib/health.server";

/**
 * Short-lived memo so a monitor polling the endpoint does not probe PostgREST on
 * every request; the facts change only when a deploy or a migration lands.
 */
let cached: { at: number; report: Awaited<ReturnType<typeof healthReport>> } | null = null;

export const Route = createFileRoute("/health.json")({
  server: {
    handlers: {
      GET: async () => {
        if (!cached || Date.now() - cached.at > 30_000) {
          cached = { at: Date.now(), report: await healthReport() };
        }
        return new Response(JSON.stringify(cached.report), {
          status: 200,
          headers: {
            "content-type": "application/json; charset=utf-8",
            "cache-control": "no-store",
          },
        });
      },
    },
  },
});
