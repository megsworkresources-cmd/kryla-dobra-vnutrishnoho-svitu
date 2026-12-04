import { createFileRoute } from "@tanstack/react-router";
import { handleClientErrorPost } from "@/lib/client-errors.server";

/**
 * Where the page reports a crash it survived. A route of its own, with no page to render:
 * the beacon posts while the document is being replaced, so this handler must answer
 * without doing anything else.
 */
export const Route = createFileRoute("/client-errors")({
  server: {
    handlers: {
      POST: ({ request }) => handleClientErrorPost(request),
    },
  },
});
