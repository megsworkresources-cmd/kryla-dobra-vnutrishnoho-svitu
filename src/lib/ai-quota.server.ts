import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";

/**
 * Durable AI spend controls, counted in credits rather than calls.
 *
 * The counters live in Postgres (`ai_usage_burst`, `ai_usage_daily`) and are moved
 * only by the definer function `reserve_ai_credit`, so a deploy, a cold start or a
 * second worker cannot reset them. Each call is charged its kind's price before
 * the model is asked: a failure keeps the charge, because the ceiling has to hold
 * even when every request fails after it.
 *
 * One credit is one US dollar of model spend. Counting calls let a short helper
 * answer and a full story consume the same unit, so the whole-app ceiling could
 * not answer how much money a day may spend; counting credits can.
 *
 * `reserve_ai_credit` returns a refusal rather than raising, so callers can answer
 * with the calm "try again later" copy the app already has instead of an error page.
 */

export type AiKind = "story" | "helper" | "voice";

export type AiQuotaReason =
  "burst" | "user_limit" | "global_limit" | "unauthorized" | "invalid" | "unavailable";

export interface AiQuotaDecision {
  allowed: boolean;
  reason?: AiQuotaReason | undefined;
  /** Credits this account has spent today for this kind, after the decision. */
  userUsed: number;
  /** Credits every account has spent today, after the decision. */
  globalUsed: number;
}

/**
 * Credits charged for one call, by kind. These approximate the model spend per
 * request: a four-scene story on Claude, one short structured helper answer, and
 * one short text-to-speech clip differ by roughly an order of magnitude.
 */
export const AI_CREDIT_COST: Record<AiKind, number> = {
  story: 0.2,
  helper: 0.06,
  voice: 0.01,
};

/**
 * Per-account ceilings per UTC day, in credits. These keep the spend the old
 * per-kind call caps allowed: 20 stories, 40 helper answers, 120 voice clips.
 */
export const AI_DAILY_CREDIT_LIMITS: Record<AiKind, number> = {
  story: 4,
  helper: 2.4,
  voice: 1.2,
};

/**
 * Per-account ceilings inside one five-minute window, in credits, so a script
 * cannot drain a day at once. Same spend as the old burst caps of 3 stories,
 * 5 helper answers and 12 voice clips.
 */
export const AI_BURST_CREDIT_LIMITS: Record<AiKind, number> = {
  story: 0.6,
  helper: 0.3,
  voice: 0.12,
};

function positiveNumber(value: string | undefined, fallback: number): number {
  const parsed = Number.parseFloat(value ?? "");
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

/**
 * Whole-app ceiling per UTC day, across every account and every kind: this is the
 * money stop, and it is what an attacker creating accounts cannot get around.
 * Overridable from the host so the ceiling can be lowered without a deploy.
 */
export function aiGlobalDailyCreditCeiling(): number {
  const configured =
    typeof process === "undefined" ? undefined : process.env["AI_DAILY_CREDIT_CEILING"];
  return positiveNumber(configured, 30);
}

type QuotaRow = {
  allowed: boolean | null;
  reason: string | null;
  user_used: number | string | null;
  global_used: number | string | null;
};

const credits = (value: number | string | null | undefined): number => {
  const parsed = typeof value === "string" ? Number.parseFloat(value) : value;
  return typeof parsed === "number" && Number.isFinite(parsed) ? parsed : 0;
};

/** Charges one call's credits against the burst, per-account and global limits, atomically. */
export async function reserveAiCall(
  supabase: SupabaseClient<Database>,
  kind: AiKind,
): Promise<AiQuotaDecision> {
  const { data, error } = await supabase.rpc("reserve_ai_credit", {
    p_kind: kind,
    p_cost: AI_CREDIT_COST[kind],
    p_user_daily_limit: AI_DAILY_CREDIT_LIMITS[kind],
    p_burst_limit: AI_BURST_CREDIT_LIMITS[kind],
    p_global_daily_limit: aiGlobalDailyCreditCeiling(),
  });

  if (error) {
    // Fail closed: a limiter that cannot answer must never mean unlimited spend.
    console.error(`[ai-quota] ${kind} check failed: ${error.message}`);
    return { allowed: false, reason: "unavailable", userUsed: 0, globalUsed: 0 };
  }

  const rows = (Array.isArray(data) ? data : [data]) as QuotaRow[] | null;
  const row = rows?.[0];
  if (!row) return { allowed: false, reason: "unavailable", userUsed: 0, globalUsed: 0 };

  return {
    allowed: row.allowed === true,
    reason: (row.reason ?? undefined) as AiQuotaReason | undefined,
    userUsed: credits(row.user_used),
    globalUsed: credits(row.global_used),
  };
}
