import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { Database } from "@/integrations/supabase/types";
import { hasAiProviderKey } from "./ai-key.server";
import { tr } from "./i18n";

export const StoryInput = z.object({
  who: z.enum(["solomiya", "taras", "olenka", "marko", "daryna", "lihtaryk"]),
  place: z.enum(["garden", "forest", "meadow", "clouds", "sky", "studio", "path", "safe"]),
  feeling: z.enum(["calm", "sad", "worried", "angry", "proud", "curious"]),
  age: z.enum(["5-7", "8-10", "11-13"]),
  lang: z.enum(["uk", "en"]),
});

type StoryContext = { supabase: SupabaseClient<Database> };

/** Exported so tests can prove the key check happens before any quota charge. */
export async function makeStoryHandler({
  data,
  context,
}: {
  data: z.infer<typeof StoryInput>;
  context: StoryContext;
}) {
    // A missing key cannot produce a story; do not spend the family's quota on it.
    if (!hasAiProviderKey())
      return {
        ok: false as const,
        error: "config",
        message: tr(
          "Казкар зараз відпочиває. Цю казку складено в застосунку, а готові казки чекають у Нічному небі.",
          data.lang,
        ),
      };
    const { reserveAiCall } = await import("./ai-quota.server");
    if (!(await reserveAiCall(context.supabase, "story")).allowed)
      return {
        ok: false as const,
        error: "busy",
        message: tr(
          "Казка цього разу не склалася. Спробуй інший вибір або відкрий готову казку.",
          data.lang,
        ),
      };
    const { generateStory, StoryError } = await import("./story.server");
    try {
      return {
        ok: true as const,
        story: await generateStory(data, process.env["LOVABLE_API_KEY"]),
      };
    } catch (error) {
      return {
        ok: false as const,
        error: error instanceof StoryError ? error.code : "fail",
        message:
          error instanceof StoryError
            ? error.message
            : tr(
                "Казка цього разу не склалася. Спробуй інший вибір або відкрий готову казку.",
                data.lang,
              ),
      };
    }
}

export const makeStory = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(StoryInput)
  .handler(({ data, context }) => makeStoryHandler({ data, context }));
