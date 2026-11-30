/**
 * Server-only readiness check for the model gateway.
 *
 * The quota is charged before a model is asked, which is right for spend control
 * but wrong when the key is missing: a deployment without `LOVABLE_API_KEY`
 * would spend a family's whole daily allowance on requests that never leave the
 * server. Callers check this first, answer from app-written content, and only
 * reserve quota when a real call can happen.
 */
export function hasAiProviderKey(): boolean {
  const env = typeof process === "undefined" ? {} : process.env;
  return Boolean(env["LOVABLE_API_KEY"]);
}
