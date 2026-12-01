/**
 * Cloudflare Turnstile widget for the caregiver sign-up and recovery forms.
 *
 * Supabase Auth only checks a CAPTCHA when the project has one configured, and the
 * client must send the token with the request (`captchaToken`). Rendering is
 * explicit, so the third-party script is fetched only when a site key exists and
 * only on the page that sends auth email — no child-facing route loads it.
 */
import { useEffect, useRef } from "react";

const SCRIPT = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

interface TurnstileOptions {
  sitekey: string;
  callback?: (token: string) => void;
  "expired-callback"?: () => void;
  "error-callback"?: () => boolean | void;
  theme?: "light" | "dark" | "auto";
}

interface TurnstileApi {
  render(element: HTMLElement, options: TurnstileOptions): string;
  remove(widgetId: string): void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

let pending: Promise<void> | null = null;

/** Loads the widget script once per page, and never twice for two widgets. */
function loadScript(): Promise<void> {
  if (typeof window === "undefined") return Promise.resolve();
  if (window.turnstile) return Promise.resolve();
  if (pending) return pending;

  pending = new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = SCRIPT;
    script.async = true;
    script.defer = true;
    script.addEventListener(
      "load",
      () => (window.turnstile ? resolve() : reject(new Error("unavailable"))),
      {
        once: true,
      },
    );
    script.addEventListener("error", () => reject(new Error("failed")), { once: true });
    document.head.appendChild(script);
  }).catch((error: unknown) => {
    // A blocked script must not poison the form forever: a later attempt retries.
    pending = null;
    throw error;
  });

  return pending;
}

export function Turnstile({
  siteKey,
  label,
  onToken,
}: {
  siteKey: string;
  label: string;
  onToken: (token: string | null) => void;
}) {
  const holder = useRef<HTMLDivElement>(null);
  // Keep the latest callback without tearing down the widget on every parent render.
  const latest = useRef(onToken);
  latest.current = onToken;

  useEffect(() => {
    let widget: string | null = null;
    let active = true;
    void loadScript()
      .then(() => {
        if (!active || !holder.current || !window.turnstile) return;
        widget = window.turnstile.render(holder.current, {
          sitekey: siteKey,
          theme: "light",
          callback: (token) => latest.current(token),
          "expired-callback": () => latest.current(null),
          "error-callback": () => {
            latest.current(null);
            return true;
          },
        });
      })
      .catch(() => {
        // Offline or blocked: no token, so the form refuses to submit rather than
        // sending a request the server would reject anyway.
        if (active) latest.current(null);
      });
    return () => {
      active = false;
      if (widget && window.turnstile) window.turnstile.remove(widget);
    };
  }, [siteKey]);

  return <div ref={holder} role="group" aria-label={label} className="min-h-[65px]" />;
}
