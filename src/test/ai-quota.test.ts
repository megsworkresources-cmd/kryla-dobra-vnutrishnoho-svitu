import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import {
  AI_BURST_CREDIT_LIMITS,
  AI_CREDIT_COST,
  AI_DAILY_CREDIT_LIMITS,
  aiGlobalDailyCreditCeiling,
  reserveAiCall,
} from "../lib/ai-quota.server";

const clientWith = (rpc: unknown) => ({ rpc }) as unknown as SupabaseClient<Database>;

describe("durable AI quota", () => {
  it("charges the kind's credits through the definer RPC with the configured limits", async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: [{ allowed: true, reason: null, user_used: "0.2", global_used: "12.4" }],
      error: null,
    });
    // PostgREST may serialise numeric as a string; the client must still return numbers.
    await expect(reserveAiCall(clientWith(rpc), "story")).resolves.toEqual({
      allowed: true,
      reason: undefined,
      userUsed: 0.2,
      globalUsed: 12.4,
    });
    expect(rpc).toHaveBeenCalledWith("reserve_ai_credit", {
      p_kind: "story",
      p_cost: AI_CREDIT_COST.story,
      p_user_daily_limit: AI_DAILY_CREDIT_LIMITS.story,
      p_burst_limit: AI_BURST_CREDIT_LIMITS.story,
      p_global_daily_limit: aiGlobalDailyCreditCeiling(),
    });
  });

  it("charges each kind its own price instead of one call unit", async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: [{ allowed: true, reason: null, user_used: 1, global_used: 1 }],
      error: null,
    });
    for (const kind of ["story", "helper", "voice"] as const) {
      await reserveAiCall(clientWith(rpc), kind);
    }
    expect(rpc.mock.calls.map((call) => call[1].p_cost)).toEqual([
      AI_CREDIT_COST.story,
      AI_CREDIT_COST.helper,
      AI_CREDIT_COST.voice,
    ]);
    expect(AI_CREDIT_COST.story).toBeGreaterThan(AI_CREDIT_COST.helper);
    expect(AI_CREDIT_COST.helper).toBeGreaterThan(AI_CREDIT_COST.voice);
    for (const cost of Object.values(AI_CREDIT_COST)) expect(cost).toBeGreaterThan(0);
  });

  it("passes a refusal reason through instead of throwing", async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: [{ allowed: false, reason: "global_limit", user_used: "0.18", global_used: "30" }],
      error: null,
    });
    await expect(reserveAiCall(clientWith(rpc), "voice")).resolves.toEqual({
      allowed: false,
      reason: "global_limit",
      userUsed: 0.18,
      globalUsed: 30,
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

  it("spends the same allowance as the old per-kind call caps", () => {
    // 20 stories, 40 helper answers and 120 voice clips per account per day, and
    // 3 / 5 / 12 in a five-minute window, are the caps the limits replaced.
    const dailyCalls = { story: 20, helper: 40, voice: 120 } as const;
    const burstCalls = { story: 3, helper: 5, voice: 12 } as const;
    for (const kind of ["story", "helper", "voice"] as const) {
      expect(Math.round(AI_DAILY_CREDIT_LIMITS[kind] / AI_CREDIT_COST[kind])).toBe(
        dailyCalls[kind],
      );
      expect(Math.round(AI_BURST_CREDIT_LIMITS[kind] / AI_CREDIT_COST[kind])).toBe(
        burstCalls[kind],
      );
    }
  });

  it("keeps the money stop above any single account's daily share", () => {
    const ceiling = aiGlobalDailyCreditCeiling();
    expect(ceiling).toBeGreaterThan(0);
    for (const limit of Object.values(AI_DAILY_CREDIT_LIMITS)) expect(limit).toBeLessThan(ceiling);
    const mostOneAccountCanSpendToday = Object.values(AI_DAILY_CREDIT_LIMITS).reduce(
      (total, limit) => total + limit,
      0,
    );
    expect(ceiling).toBeGreaterThan(mostOneAccountCanSpendToday);
  });
});
