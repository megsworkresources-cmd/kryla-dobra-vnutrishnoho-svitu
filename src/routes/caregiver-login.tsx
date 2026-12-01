import { useEffect, useRef, useState, type FormEvent } from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { Btn, Scene } from "@/components/Scene";
import { supabase } from "@/integrations/supabase/client";
import { safeReturnPath } from "@/lib/caregiver-guard";
import { useT } from "@/lib/i18n";
import {
  clearResendCooldown,
  RECOVERY_KEY,
  recoveryRequested,
  resendCooldownLeft,
  startResendCooldown,
} from "@/lib/caregiver-session";
import { caregiverAuthError, isEmailNotConfirmed } from "@/lib/caregiver-auth-error";
import { CAREGIVER_PASSWORD_MIN_LENGTH } from "@/lib/caregiver-password";
import { turnstileSiteKey } from "@/lib/turnstile";
import { Turnstile } from "@/components/Turnstile";

type Mode = "signin" | "signup" | "forgot";

export const Route = createFileRoute("/caregiver-login")({
  validateSearch: (s: Record<string, unknown>) => ({
    redirect: safeReturnPath(s["next"] ?? s["redirect"]),
  }),
  head: () => ({
    meta: [
      { title: "Вхід для дорослих — Тихе Місце" },
      {
        name: "description",
        content: "Вхід лише для батьків і опікунів. Дітям акаунт не потрібен.",
      },
      { property: "og:title", content: "Вхід для дорослих — Тихе Місце" },
      { property: "og:description", content: "Вхід для батьків і опікунів до панелі прогресу." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: CaregiverLogin,
});

const field =
  "mt-1 block min-h-12 w-full rounded-2xl border-2 border-border bg-background px-4 text-base text-foreground";

function CaregiverLogin() {
  const t = useT();
  const navigate = useNavigate();
  const { redirect } = Route.useSearch();
  const [mode, setMode] = useState<Mode>("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [resending, setResending] = useState(false);
  const [canResend, setCanResend] = useState(false);
  const [cooldown, setCooldown] = useState(() => resendCooldownLeft());
  const [msg, setMsg] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  // A CAPTCHA token is single-use, so the widget is remounted after every attempt.
  const [captcha, setCaptcha] = useState<string | null>(null);
  const [captchaAttempt, setCaptchaAttempt] = useState(0);

  const tRef = useRef(t);
  tRef.current = t;
  // Countdown that keeps repeated presses from spending the email quota.
  useEffect(() => {
    if (cooldown <= 0) return;
    const id = window.setTimeout(() => setCooldown((s) => Math.max(0, s - 1)), 1000);
    return () => window.clearTimeout(id);
  }, [cooldown]);
  useEffect(() => {
    if (cooldown === 0) clearResendCooldown();
  }, [cooldown]);
  // Already signed in → go straight back.
  useEffect(() => {
    let active = true;
    let saved: string | null = null;
    try {
      saved = sessionStorage.getItem(RECOVERY_KEY);
    } catch {
      /* optional storage */
    }
    if (recoveryRequested(window.location.hash, saved)) {
      void navigate({ to: "/reset-password", replace: true });
      return;
    }
    void supabase.auth
      .getUser()
      .then(({ data }) => {
        if (active && data.user) void navigate({ to: redirect as never, replace: true });
      })
      .catch(() => {
        if (active)
          setMsg({
            kind: "err",
            text: tRef.current("Не вдалося завершити дію. Перевірте дані й спробуйте ще раз."),
          });
      });
    return () => {
      active = false;
    };
  }, [navigate, redirect]);

  const siteKey = turnstileSiteKey();
  // Signing in cannot carry a CAPTCHA token; only the three requests that send mail can.
  const captchaFor = Boolean(siteKey) && (mode === "signup" || mode === "forgot");
  const captchaShown = Boolean(siteKey) && (mode === "signup" || mode === "forgot" || canResend);

  const resetCaptcha = () => {
    if (!siteKey) return;
    // A used or expired token is worthless, so hand the adult a fresh widget to solve.
    setCaptcha(null);
    setCaptchaAttempt((n) => n + 1);
  };

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy || resending) return;
    // With a CAPTCHA configured, an account or an email must carry a solved token:
    // Supabase would reject the request anyway, and a bot that skips the widget must
    // not get to spend an email send or create a fresh AI allowance.
    if (captchaFor && !captcha) {
      setMsg({ kind: "err", text: t("Дочекайтеся перевірки безпеки й спробуйте ще раз.") });
      return;
    }
    setBusy(true);
    setCanResend(false);
    setMsg(null);
    try {
      if (mode === "signin") {
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) throw error;
        navigate({ to: redirect as never, replace: true });
      } else if (mode === "signup") {
        const { error } = await supabase.auth.signUp({
          email,
          password,
          options: {
            emailRedirectTo: `${window.location.origin}/caregiver-login?redirect=${encodeURIComponent(redirect)}`,
            // Omitted entirely when no CAPTCHA is configured, so the request is unchanged.
            ...(captcha ? { captchaToken: captcha } : {}),
          },
        });
        if (error) throw error;
        setMsg({ kind: "ok", text: t("Перевірте пошту й підтвердьте адресу, потім увійдіть.") });
        setMode("signin");
        setCanResend(true);
        // Sign-up already sent one email.
        setCooldown(startResendCooldown());
      } else {
        const { error } = await supabase.auth.resetPasswordForEmail(email, {
          redirectTo: `${window.location.origin}/reset-password`,
          ...(captcha ? { captchaToken: captcha } : {}),
        });
        if (error) throw error;
        setMsg({ kind: "ok", text: t("Якщо такий акаунт є, ми надіслали лист для зміни пароля.") });
      }
    } catch (error) {
      setCanResend(isEmailNotConfirmed(error));
      setMsg({
        kind: "err",
        text: t(caregiverAuthError(error, mode)),
      });
    } finally {
      setBusy(false);
      resetCaptcha();
    }
  }

  async function resend() {
    if (busy || resending || cooldown > 0 || !email) return;
    if (siteKey && !captcha) {
      setMsg({ kind: "err", text: t("Дочекайтеся перевірки безпеки й спробуйте ще раз.") });
      return;
    }
    setResending(true);
    setMsg(null);
    try {
      const { error } = await supabase.auth.resend({
        type: "signup",
        email,
        options: {
          emailRedirectTo: `${window.location.origin}/caregiver-login?redirect=${encodeURIComponent(redirect)}`,
        },
      });
      if (error) throw error;
      setMsg({
        kind: "ok",
        text: t("Лист надіслано ще раз. Перевірте пошту й підтвердьте адресу, потім увійдіть."),
      });
    } catch (error) {
      setMsg({
        kind: "err",
        text: t(caregiverAuthError(error, "resend")),
      });
    } finally {
      // Failed attempts count against the quota too, so wait between any attempts.
      setCooldown(startResendCooldown());
      setResending(false);
      resetCaptcha();
    }
  }

  const heading = {
    signin: "Вхід для дорослих",
    signup: "Створити акаунт дорослого",
    forgot: "Відновити пароль",
  }[mode];

  return (
    <Scene title="Для дорослих" back="/">
      <div className="mx-auto max-w-md space-y-4">
        <p className="paper-card p-4 text-sm">
          {t(
            "Цей вхід лише для батьків і опікунів. Дітям акаунт не потрібен — уся гра працює без нього. Дані дитини залишаються на цьому пристрої.",
          )}
        </p>
        <form
          onSubmit={submit}
          className="paper-card space-y-4 p-5"
          aria-labelledby="cg-h"
          aria-busy={busy || resending}
        >
          <h2 id="cg-h" className="font-display text-2xl font-bold">
            {t(heading)}
          </h2>
          <label className="block text-sm font-semibold">
            {t("Електронна пошта дорослого")}
            <input
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className={field}
            />
          </label>
          {mode !== "forgot" && (
            <label className="block text-sm font-semibold">
              {t("Пароль")}
              <input
                type="password"
                required
                minLength={mode === "signup" ? CAREGIVER_PASSWORD_MIN_LENGTH : undefined}
                autoComplete={mode === "signup" ? "new-password" : "current-password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className={field}
              />
            </label>
          )}
          {msg && (
            <p
              role={msg.kind === "err" ? "alert" : "status"}
              className={`text-sm font-semibold ${msg.kind === "err" ? "text-destructive" : "text-primary"}`}
            >
              {msg.text}
            </p>
          )}
          {captchaShown && siteKey && (
            <Turnstile
              key={captchaAttempt}
              siteKey={siteKey}
              label={t("Перевірка безпеки")}
              onToken={setCaptcha}
            />
          )}
          {canResend && (
            <Btn
              type="button"
              variant="soft"
              disabled={busy || resending || cooldown > 0}
              onClick={resend}
              className="w-full"
            >
              {resending
                ? t("Надсилаємо лист…")
                : cooldown > 0
                  ? t("Надіслати лист ще раз ({s} с)", { s: cooldown })
                  : t("Надіслати лист ще раз")}
            </Btn>
          )}
          <Btn type="submit" disabled={busy || resending} className="w-full">
            {busy
              ? t(
                  { signin: "Входимо…", signup: "Створюємо акаунт…", forgot: "Надсилаємо лист…" }[
                    mode
                  ],
                )
              : t({ signin: "Увійти", signup: "Створити акаунт", forgot: "Надіслати лист" }[mode])}
          </Btn>
          <div className="flex flex-wrap justify-center gap-2 text-sm">
            {mode !== "signin" && (
              <Btn
                disabled={busy}
                variant="ghost"
                onClick={() => {
                  setMode("signin");
                  setCanResend(false);
                  setMsg(null);
                }}
              >
                {t("Маю акаунт — увійти")}
              </Btn>
            )}
            {mode !== "signup" && (
              <Btn
                disabled={busy}
                variant="ghost"
                onClick={() => {
                  setMode("signup");
                  setCanResend(false);
                  setMsg(null);
                }}
              >
                {t("Створити акаунт")}
              </Btn>
            )}
            {mode !== "forgot" && (
              <Btn
                disabled={busy}
                variant="ghost"
                onClick={() => {
                  setMode("forgot");
                  setCanResend(false);
                  setMsg(null);
                }}
              >
                {t("Забули пароль?")}
              </Btn>
            )}
          </div>
        </form>
      </div>
    </Scene>
  );
}
