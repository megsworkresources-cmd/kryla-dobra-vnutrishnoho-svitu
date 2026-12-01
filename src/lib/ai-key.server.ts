/**
 * Server-only readiness check for the model gateway.
 *
 * The quota is charged before a model is asked, which is right for spend control
 * but wrong when the key is missing: a deployment without `LOVABLE_API_KEY`
 * would spend a family's whole daily allowance on requests that never leave the
 * server. Callers check this first, answer from app-written content, and only
 * reserve quota when a real call can happen.
 *
 * The key alone is not the whole answer. A preview deployment must never spend the
 * production Lovable AI credits, even when the key was scoped to Preview by
 * mistake, and an operator needs a way to switch AI off on a host without deleting
 * a secret from a dashboard.
 */

export type AiOffReason = "preview" | "disabled" | "no_key";

function runtimeEnv(key: string): string | undefined {
  return typeof process === "undefined" ? undefined : process.env[key];
}

export function hasAiProviderKey(): boolean {
  return Boolean(runtimeEnv("LOVABLE_API_KEY"));
}

/**
 * Whether the operator's kill switch is engaged. "0" and "false" keep a variable
 * that exists but should not fire readable. Exported so the health endpoint can
 * report the switch itself, not only the reason it won, and a containment check can
 * prove the switch works on a host whose model key is also missing.
 */
export function aiSwitchEngaged(disabled: string | undefined): boolean {
  return Boolean(disabled && disabled !== "0" && disabled.toLowerCase() !== "false");
}

/**
 * Why AI must not be called here, or null when it may be. Kept pure so the health
 * endpoint can report the same decision it would make at request time.
 */
export function aiOffReasonFor(env: {
  providerKey?: string | undefined;
  vercelEnv?: string | undefined;
  disabled?: string | undefined;
}): AiOffReason | null {
  // Vercel sets VERCEL_ENV itself: "production", "preview" or "development".
  if (env.vercelEnv === "preview") return "preview";
  // The switch is checked before the key: a host that is both switched off and
  // missing a key must report the operator's decision, so containment is provable.
  if (aiSwitchEngaged(env.disabled)) return "disabled";
  if (!env.providerKey) return "no_key";
  return null;
}

export function aiOffReason(): AiOffReason | null {
  return aiOffReasonFor({
    providerKey: runtimeEnv("LOVABLE_API_KEY"),
    vercelEnv: runtimeEnv("VERCEL_ENV"),
    disabled: runtimeEnv("AI_DISABLED"),
  });
}

/** True only when a call could both reach the model and is allowed to. */
export function aiEnabled(): boolean {
  return aiOffReason() === null;
}
