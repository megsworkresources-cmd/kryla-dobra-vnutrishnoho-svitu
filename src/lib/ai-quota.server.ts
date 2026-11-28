import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";

/**
 * Durable AI spend controls.
 *
 * The counters live in Postgres (`ai_usage_burst`, `ai_usage_daily`) and are moved
 * only by the definer function `reserve_ai_call`, so a deploy, a cold start or a
 * second worker cannot reset them. Each call is charged before the model is asked:
 * a failure keeps the charge, because the ceiling has to hold even when every
 * request fails after it.
 *
 * `reserve_ai_call` returns a refusal rather than raising, so callers can answer
 * with the calm "try again later" copy the app already has instead of an error page.
 */

export type AiKind = "story" | "helper" | "voice";

export type AiQuotaReason =
  "burst" | "user_limit" | "global_limit" | "unauthorized" | "invalid" | "unavailable";

export interface AiQuotaDecision {
  allowed: boolean;
  reason?: AiQuotaReason | undefined;
  /** Calls this account has used today for this kind, after the decision. */
  userUsed: number;
  /** Calls every account has used today, after the decision. */
  globalUsed: number;
}

/** Per-account ceilings per UTC day. */
export const AI_DAILY_LIMITS: Record<AiKind, number> = {
  story: 20,
  helper: 40,
  voice: 120,
};

/** Per-account ceilings inside one five-minute window, so a script cannot drain a day at once. */
export const AI_BURST_LIMITS: Record<AiKind, number> = {
  story: 3,
  helper: 5,
  voice: 12,
};

function positiveInteger(value: string | undefined, fallback: number): number {
  const parsed = Number.parseInt(value ?? "", 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

/**
 * Whole-app ceiling per UTC day, across every account: this is the money stop, and
 * it is what an attacker creating accounts cannot get around. Overridable from the
 * host so the ceiling can be lowered without a deploy.
 */
export function aiGlobalDailyCeiling(): number {
  const configured =
    typeof process === "undefined" ? undefined : process.env["AI_DAILY_CALL_CEILING"];
  return positiveInteger(configured, 300);
}

type QuotaRow = {
  allowed: boolean | null;
  reason: string | null;
  user_used: number | null;
  global_used: number | null;
};

/** Charges one call against the burst, per-account and global limits, atomically. */
export async function reserveAiCall(
  supabase: SupabaseClient<Database>,
  kind: AiKind,
): Promise<AiQuotaDecision> {
  const { data, error } = await supabase.rpc("reserve_ai_call", {
    p_kind: kind,
    p_user_daily_limit: AI_DAILY_LIMITS[kind],
    p_burst_limit: AI_BURST_LIMITS[kind],
    p_global_daily_limit: aiGlobalDailyCeiling(),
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
    userUsed: row.user_used ?? 0,
    globalUsed: row.global_used ?? 0,
  };
}
