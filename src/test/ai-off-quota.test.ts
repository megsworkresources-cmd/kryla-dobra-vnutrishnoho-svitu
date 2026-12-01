import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { reserveAiCall } = vi.hoisted(() => ({ reserveAiCall: vi.fn() }));
vi.mock("@/lib/ai-quota.server", () => ({ reserveAiCall }));

import { findActivity } from "@/content/catalog";
import { makeStoryHandler } from "@/lib/story.functions";
import { askHelperHandler } from "@/lib/suggest.functions";
import { speakNaturalHandler } from "@/lib/voice.functions";

/**
 * A host without LOVABLE_API_KEY must not spend the family's daily AI allowance.
 *
 * These are the real handlers the server functions run, with a stub Supabase
 * client: with no key each one answers before `reserve_ai_credit` is imported,
 * so the limiter cannot be charged. If a future edit moves the quota call above
 * the key check, `reserveAiCall` is called here and the test fails.
 */
const context = { supabase: {} as never };

beforeEach(() => {
  reserveAiCall.mockReset();
  reserveAiCall.mockResolvedValue({ allowed: true, userUsed: 0, globalUsed: 0 });
  vi.stubEnv("LOVABLE_API_KEY", "");
});
afterEach(() => {
  vi.unstubAllEnvs();
});

it("composes a story without charging quota when the key is absent", async () => {
  const result = await makeStoryHandler({
    data: { who: "solomiya", place: "sky", feeling: "calm", age: "8-10", lang: "uk" },
    context,
  });
  expect(result).toMatchObject({ ok: false, error: "config" });
  expect(reserveAiCall).not.toHaveBeenCalled();
});

it("answers the helper from the catalogue without charging quota", async () => {
  const result = await askHelperHandler({
    data: { text: "мені сумно", age: "8-10", lang: "uk" },
    context,
  });
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error("expected a local suggestion");
  if (!("local" in result.suggestion) || !result.suggestion.local)
    throw new Error("expected a local suggestion");
  expect(result.suggestion.local).toBe(true);
  expect(findActivity(result.suggestion.activity)).toBeTruthy();
  expect(reserveAiCall).not.toHaveBeenCalled();
});

it("falls back to device speech without charging quota", async () => {
  const result = await speakNaturalHandler({
    data: {
      text: "Привіт! Я Соломія. Так звучить мій голос.",
      voice: "Leda",
      lang: "uk",
      style: "narrator",
    },
    context,
  });
  expect(result).toEqual({ ok: false, error: "config" });
  expect(reserveAiCall).not.toHaveBeenCalled();
});

/**
 * Positive control: with a key present the limiter is reached exactly once.
 * The mock refuses the request, so no model call happens, but this proves the
 * zero-call assertions above measure the key check rather than a handler that
 * never gets as far as the limiter at all.
 */
describe("positive control: a configured key reaches the limiter", () => {
  beforeEach(() => {
    vi.stubEnv("LOVABLE_API_KEY", "test-key");
    reserveAiCall.mockResolvedValue({
      allowed: false,
      reason: "burst",
      userUsed: 0,
      globalUsed: 0,
    });
  });

  it("story asks the limiter once before refusing", async () => {
    const result = await makeStoryHandler({
      data: { who: "solomiya", place: "sky", feeling: "calm", age: "8-10", lang: "uk" },
      context,
    });
    expect(reserveAiCall).toHaveBeenCalledTimes(1);
    expect(reserveAiCall).toHaveBeenCalledWith(context.supabase, "story");
    expect(result).toMatchObject({ ok: false, error: "busy" });
  });

  it("helper asks the limiter once before falling back", async () => {
    const result = await askHelperHandler({
      data: { text: "мені сумно", age: "8-10", lang: "uk" },
      context,
    });
    expect(reserveAiCall).toHaveBeenCalledTimes(1);
    expect(reserveAiCall).toHaveBeenCalledWith(context.supabase, "helper");
    expect(result.ok).toBe(true);
  });

  it("voice asks the limiter once before falling back", async () => {
    const result = await speakNaturalHandler({
      data: {
        text: "Привіт! Я Соломія. Так звучить мій голос.",
        voice: "Leda",
        lang: "uk",
        style: "narrator",
      },
      context,
    });
    expect(reserveAiCall).toHaveBeenCalledTimes(1);
    expect(reserveAiCall).toHaveBeenCalledWith(context.supabase, "voice");
    expect(result).toEqual({ ok: false, error: "busy" });
  });
});
