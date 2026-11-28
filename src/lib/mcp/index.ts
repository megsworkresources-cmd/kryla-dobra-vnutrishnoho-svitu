import { auth, defineMcp } from "@lovable.dev/mcp-js";
import listActivities from "./tools/list-activities";
import getActivity from "./tools/get-activity";
/**
 * The MCP issuer is the app's own auth server, so its project ref comes from the same
 * build-time configuration the Supabase client uses — never from a value baked in here.
 */
const projectRef =
  import.meta.env["VITE_SUPABASE_PROJECT_ID"] ||
  /^https:\/\/([a-z0-9]+)\.supabase\.co/.exec(import.meta.env["VITE_SUPABASE_URL"] ?? "")?.[1];

if (!projectRef) {
  throw new Error(
    "Missing VITE_SUPABASE_PROJECT_ID and VITE_SUPABASE_URL; the MCP issuer needs one of them. Copy .env.example to .env and fill it in.",
  );
}

export default defineMcp({
  name: "kryla-dobra-vnutrishnoho-svitu",
  title: "Kryla Dobra Vnutrishnoho Svitu",
  version: "0.1.0",
  instructions:
    "Read the Ukrainian wellbeing activity catalog. Participation is optional; do not diagnose or pressure children. These tools cannot access device-only drawings, progress, preferences or child text. Use list_activities before get_activity.",
  auth: auth.oauth.issuer({
    issuer: `https://${projectRef}.supabase.co/auth/v1`,
    acceptedAudiences: "authenticated",
  }),
  tools: [listActivities, getActivity],
});
