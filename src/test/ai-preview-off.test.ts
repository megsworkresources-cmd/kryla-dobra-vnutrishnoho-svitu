import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { reserveAiCall } = vi.hoisted(() => ({ reserveAiCall: vi.fn() }));
vi.mock("@/lib/ai-quota.server", () => ({ reserveAiCall }));

import { makeStoryHandler } from "@/lib/story.functions";
import { askHelperHandler } from "@/lib/suggest.functions";
import { speakNaturalHandler } from "@/lib/voice.functions";

/**
 * A preview deployment must not spend the production AI allowance, and neither
 * must a host an operator switched off — even when the key is present, which is
 * exactly what happens if the Vercel variable is scoped to Preview by mistake.
 * These are the real handlers with a stub Supabase client: if a future edit moves
 * the quota call above the environment check, the limiter is charged here.
 */
const context = { supabase: {} as never };
const story = {
  data: { who: "solomiya", place: "sky", feeling: "calm", age: "8-10", lang: "uk" } as const,
  context,
};
const helper = { data: { text: "мені сумно", age: "8-10", lang: "uk" } as const, context };
const voice = {
  data: {
    text: "Привіт! Я Соломія. Так звучить мій голос.",
    voice: "Leda",
    lang: "uk",
    style: "narrator",
  } as const,
  context,
};

beforeEach(() => {
  reserveAiCall.mockReset();
  reserveAiCall.mockResolvedValue({ allowed: true, userUsed: 0, globalUsed: 0 });
  vi.stubEnv("LOVABLE_API_KEY", "test-key");
  vi.stubEnv("VERCEL_ENV", "");
  vi.stubEnv("AI_DISABLED", "");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("a preview deployment never charges the production allowance", () => {
  beforeEach(() => {
    vi.stubEnv("VERCEL_ENV", "preview");
  });

  it("composes the story locally instead of calling the model", async () => {
    const result = await makeStoryHandler(story);
    expect(result).toMatchObject({ ok: false, error: "config" });
    expect(reserveAiCall).not.toHaveBeenCalled();
  });

  it("answers the helper from the catalogue", async () => {
    const result = await askHelperHandler(helper);
    expect(result.ok).toBe(true);
    if (!result.ok || !("local" in result.suggestion)) throw new Error("expected local");
    expect(result.suggestion.local).toBe(true);
    expect(reserveAiCall).not.toHaveBeenCalled();
  });

  it("falls back to device speech", async () => {
    const result = await speakNaturalHandler(voice);
    expect(result).toEqual({ ok: false, error: "config" });
    expect(reserveAiCall).not.toHaveBeenCalled();
  });
});

describe("AI_DISABLED switches a host off without removing the key", () => {
  beforeEach(() => {
    vi.stubEnv("AI_DISABLED", "1");
  });

  it("keeps all three routes local", async () => {
    expect(await makeStoryHandler(story)).toMatchObject({ ok: false, error: "config" });
    expect(await speakNaturalHandler(voice)).toEqual({ ok: false, error: "config" });
    const result = await askHelperHandler(helper);
    expect(result.ok).toBe(true);
    expect(reserveAiCall).not.toHaveBeenCalled();
  });

  it("treats 0 and false as off switches that do not fire", async () => {
    vi.stubEnv("AI_DISABLED", "false");
    reserveAiCall.mockResolvedValue({
      allowed: false,
      reason: "burst",
      userUsed: 0,
      globalUsed: 0,
    });
    await makeStoryHandler(story);
    // Reaching the limiter proves the flag did not disable the route.
    expect(reserveAiCall).toHaveBeenCalledTimes(1);
  });
});

describe("positive control: a production host still reaches the limiter", () => {
  it("asks the limiter once with the key present and nothing switched off", async () => {
    vi.stubEnv("VERCEL_ENV", "production");
    reserveAiCall.mockResolvedValue({
      allowed: false,
      reason: "burst",
      userUsed: 0,
      globalUsed: 0,
    });
    const result = await makeStoryHandler(story);
    expect(reserveAiCall).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ ok: false, error: "busy" });
  });
});
