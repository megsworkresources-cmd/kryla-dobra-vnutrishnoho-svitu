import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import {
  AI_BURST_LIMITS,
  AI_DAILY_LIMITS,
  aiGlobalDailyCeiling,
  reserveAiCall,
} from "../lib/ai-quota.server";

const clientWith = (rpc: unknown) => ({ rpc }) as unknown as SupabaseClient<Database>;

describe("durable AI quota", () => {
  it("charges the call through the definer RPC with the configured limits", async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: [{ allowed: true, reason: null, user_used: 1, global_used: 9 }],
      error: null,
    });
    await expect(reserveAiCall(clientWith(rpc), "story")).resolves.toEqual({
      allowed: true,
      reason: undefined,
      userUsed: 1,
      globalUsed: 9,
    });
    expect(rpc).toHaveBeenCalledWith("reserve_ai_call", {
      p_kind: "story",
      p_user_daily_limit: AI_DAILY_LIMITS.story,
      p_burst_limit: AI_BURST_LIMITS.story,
      p_global_daily_limit: aiGlobalDailyCeiling(),
    });
  });

  it("passes a refusal reason through instead of throwing", async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: [{ allowed: false, reason: "global_limit", user_used: 4, global_used: 300 }],
      error: null,
    });
    await expect(reserveAiCall(clientWith(rpc), "voice")).resolves.toEqual({
      allowed: false,
      reason: "global_limit",
      userUsed: 4,
      globalUsed: 300,
    });
  });

  it("fails closed when the limiter cannot answer", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const rpc = vi.fn().mockResolvedValue({ data: null, error: new Error("connection refused") });
    await expect(reserveAiCall(clientWith(rpc), "helper")).resolves.toEqual({
      allowed: false,
      reason: "unavailable",
      userUsed: 0,
      globalUsed: 0,
    });
  });

  it("fails closed on an empty result", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: [], error: null });
    await expect(reserveAiCall(clientWith(rpc), "story")).resolves.toMatchObject({
      allowed: false,
      reason: "unavailable",
    });
  });

  it("keeps the money stop above any single account's daily share", () => {
    const ceiling = aiGlobalDailyCeiling();
    expect(ceiling).toBeGreaterThan(0);
    for (const limit of Object.values(AI_DAILY_LIMITS)) expect(limit).toBeLessThanOrEqual(ceiling);
    for (const limit of Object.values(AI_BURST_LIMITS))
      expect(limit).toBeLessThan(AI_DAILY_LIMITS.story + limit);
  });
});
