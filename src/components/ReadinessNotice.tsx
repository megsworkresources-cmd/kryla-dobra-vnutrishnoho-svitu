import { useEffect, useState } from "react";
import { useT } from "@/lib/i18n";

/**
 * Adult-facing notice that the online features are degraded.
 *
 * `/health.json` reports readiness as booleans only, so the app itself can tell a
 * grown-up why new stories and the helper are unavailable — instead of leaving
 * that fact in a GitHub issue while the child only sees prepared content.
 */
export function ReadinessNotice() {
  const t = useT();
  const [aiDown, setAiDown] = useState(false);
  useEffect(() => {
    let live = true;
    fetch("/health.json", { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then((report: { ai?: { providerKey?: boolean } } | null) => {
        if (live && report?.ai?.providerKey === false) setAiDown(true);
      })
      .catch(() => {
        // A probe that cannot be read stays silent: this notice is advice, not a blocker.
      });
    return () => {
      live = false;
    };
  }, []);
  if (!aiDown) return null;
  return (
    <section aria-label={t("Стан застосунку")} className="paper-card space-y-2 p-4" role="status">
      <p className="font-bold">{t("Нові казки, помічник і живі голоси зараз недоступні.")}</p>
      <p className="text-sm text-muted-foreground">
        {t(
          "Готові казки, ігри та голос пристрою працюють. Онлайн-функції повернуться, коли дорослий їх увімкне.",
        )}
      </p>
    </section>
  );
}
