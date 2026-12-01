import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { Database } from "@/integrations/supabase/types";
import { aiEnabled } from "./ai-key.server";

export const NATURAL_VOICES = [
  "Leda",
  "Aoede",
  "Kore",
  "Zephyr",
  "Puck",
  "Orus",
  "Charon",
  "Fenrir",
] as const;

const VoiceInput = z.object({
  text: z.string().trim().min(1).max(600),
  voice: z.enum(NATURAL_VOICES),
  lang: z.enum(["uk", "en"]),
  style: z.enum(["narrator", "solomiya", "olenka", "daryna", "taras", "marko", "lihtaryk"]),
});

/** Exported so tests can prove the key check happens before any quota charge. */
export async function speakNaturalHandler({
  data,
  context,
}: {
  data: z.infer<typeof VoiceInput>;
  context: { supabase: SupabaseClient<Database> };
}) {
  const { isAppLine } = await import("./i18n");
  // Only app-written lines may be voiced; anything else falls back to device speech,
  // and a rejected line never spends the account's AI quota.
  if (!isAppLine(data.text)) return { ok: false as const, error: "not_allowed" };
  // No key, a preview deployment or an explicit off switch means no synthesis: answer
  // immediately and leave the quota untouched.
  if (!aiEnabled()) return { ok: false as const, error: "config" };
  const { reserveAiCall } = await import("./ai-quota.server");
  if (!(await reserveAiCall(context.supabase, "voice")).allowed)
    return { ok: false as const, error: "busy" };
  const { synthesize, VoiceError } = await import("./voice.server");
  try {
    return {
      ok: true as const,
      audio: await synthesize(data.text, data.voice, data.lang, data.style),
    };
  } catch (e) {
    return { ok: false as const, error: e instanceof VoiceError ? e.message : "fail" };
  }
}

export const speakNatural = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(VoiceInput)
  .handler(({ data, context }) => speakNaturalHandler({ data, context }));
