/**
 * Public Cloudflare Turnstile site key, when the caregiver forms should show a
 * security check.
 *
 * The site key is public by design; the matching secret key belongs only in the
 * Supabase dashboard (Authentication → Attack Protection → CAPTCHA), never in this
 * app or its build. Leaving this variable unset keeps the forms exactly as they
 * are today: no third-party script is fetched and no token is sent, which is also
 * how the app ships before a key exists.
 */
export function turnstileSiteKey(): string | undefined {
  const key = import.meta.env["VITE_TURNSTILE_SITE_KEY"];
  return typeof key === "string" && key.trim() ? key.trim() : undefined;
}
