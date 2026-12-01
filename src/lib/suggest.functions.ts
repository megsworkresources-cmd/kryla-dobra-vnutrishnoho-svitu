import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { localSuggestion } from "@/content/helper-fallback.i18n";
import type { Database } from "@/integrations/supabase/types";
import { aiEnabled } from "./ai-key.server";

const HelperInput = z.object({
  text: z.string().trim().min(2).max(500),
  age: z.enum(["5-7", "8-10", "11-13"]),
  lang: z.enum(["uk", "en"]).default("uk"),
});

/** Exported so tests can prove the key check happens before any quota charge. */
export async function askHelperHandler({
  data,
  context,
}: {
  data: z.infer<typeof HelperInput>;
  context: { supabase: SupabaseClient<Database> };
}) {
  // No key, a preview deployment or an explicit off switch: no model call, no
  // quota charge, answer from the app's own catalogue.
  if (!aiEnabled()) return { ok: true as const, suggestion: localSuggestion(data.text, data.lang) };
  const { reserveAiCall } = await import("./ai-quota.server");
  if (!(await reserveAiCall(context.supabase, "helper")).allowed)
    return { ok: true as const, suggestion: localSuggestion(data.text, data.lang) };
  const { suggestActivity } = await import("./suggest.server");
  try {
    return {
      ok: true as const,
      suggestion: await suggestActivity(data.text, data.age, data.lang),
    };
  } catch {
    // A model outage must not leave a child without an answer.
    return { ok: true as const, suggestion: localSuggestion(data.text, data.lang) };
  }
}

export const askHelper = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(HelperInput)
  .handler(({ data, context }) => askHelperHandler({ data, context }));
