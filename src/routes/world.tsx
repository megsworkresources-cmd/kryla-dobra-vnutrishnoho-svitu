import { QUESTS, QUEST_IDS } from "@/content/quests.i18n";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { Btn } from "@/components/Scene";
import { ChevronRight, Settings2, Users } from "lucide-react";
import map from "@/assets/world-map.webp";
import { PLACES, placeImage } from "@/content/places";
import { BottomNav } from "@/components/BottomNav";
import { LangToggle } from "@/components/LangToggle";
import { Glyph } from "@/components/Glyph";
import { t, useT } from "@/lib/i18n";
import { useWebMCP } from "use-webmcp-tool";
import { runWebMCPTool } from "@/lib/webmcp-telemetry";
import { itemAtOr } from "@/content/list";

export const Route = createFileRoute("/world")({
  head: () => ({
    meta: [
      { title: t("Мапа світу — Тихе Місце") },
      {
        name: "description",
        content: t(
          "Вісім чарівних місць: ліс почуттів, луг дихання, королівство хмар, нічне небо та інші.",
        ),
      },
      { property: "og:title", content: t("Мапа світу — Тихе Місце") },
      { property: "og:description", content: t("Обери, куди вирушити сьогодні.") },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: World,
});

// Balanced zigzag so bubbles never crowd each other on narrow phones.
const SPOTS = Array.from({ length: 14 }, (_, i) => [i % 2 ? 72 : 28, 2 + i * 6.7] as const);

/** Small story bubbles sit in the centre gaps between the zigzag places. */
const EXTRAS = [
  { to: "/bedtime", label: "Казка на ніч", img: "sky", pos: 2 },
  { to: "/stroll", label: "Повільна прогулянка", img: "meadow", pos: 4 },
  { to: "/puddles", label: "Калюжки", img: "clouds", pos: 6 },
  { to: "/maze", label: "Стежка Ліхтарика", img: "path", pos: 9 },
  { to: "/count", label: "Уважний луг", img: "garden", pos: 11 },
  { to: "/together", label: "Разом", img: "safe", pos: 13 },
] as const;

const PLACE_SLOTS = SPOTS.map((_, i) => i).filter((i) => !EXTRAS.some((e) => e.pos === i));

function World() {
  const t = useT();
  const navigate = useNavigate();
  const [askGames, setAskGames] = useState(false);
  useWebMCP({
    name: "list_world_places",
    description:
      "Read the eight places visible on the current world map. No child data is included.",
    annotations: { readOnlyHint: true },
    execute: () =>
      runWebMCPTool("list_world_places", () =>
        PLACES.map((p) => `${p.id}: ${t(p.name)} — ${p.to}`).join("\n"),
      ),
  });

  return (
    <div className="relative flex min-h-dvh flex-col bg-ink">
      <img
        src={map}
        alt={t("Чарівна долина з лісом, лугом, хмарним замком і нічним небом")}
        width={1088}
        height={1920}
        className="fixed inset-0 h-full w-full object-cover"
      />
      {/* butterflies */}
      <div
        className="pointer-events-none absolute left-[40%] top-[55%] animate-flutter"
        aria-hidden
      >
        <Glyph name="butterfly" className="h-6 w-6" />
      </div>

      <header className="sticky top-0 z-20 flex flex-wrap items-center gap-2 p-3 pt-[max(0.75rem,env(safe-area-inset-top))]">
        <h1 className="sr-only">{t("Мапа світу")}</h1>
        <Link
          to="/"
          className="paper-card flex h-12 min-w-0 flex-1 items-center px-4 font-display text-lg font-bold sm:flex-none"
        >
          <span className="truncate">{t("Тихе Місце")}</span>
        </Link>
        <LangToggle />
        <div className="grid w-full grid-cols-6 gap-1 sm:ml-auto sm:flex sm:w-auto sm:shrink-0 sm:items-center sm:gap-2">
          <Link
            to="/explore"
            className="paper-card flex h-12 min-w-11 items-center justify-center gap-1 px-2 text-sm font-bold sm:px-3"
            aria-label={t("Уся мапа")}
          >
            <Glyph name="search" className="h-5 w-5" />
            <span className="hidden sm:inline">{t("Уся мапа")}</span>
          </Link>
          <Link
            to="/friends"
            className="paper-card flex h-12 min-w-11 items-center justify-center gap-1 px-2 text-sm font-bold sm:px-3"
            aria-label={t("Мої друзі-персонажі")}
          >
            <Users className="h-5 w-5" />
            <span className="hidden sm:inline">{t("Друзі")}</span>
          </Link>
          <button
            type="button"
            onClick={() => setAskGames(true)}
            className="paper-card flex h-12 min-w-11 items-center justify-center gap-1 px-2 text-sm font-bold sm:px-3"
            aria-label={t("Ігри")}
          >
            <Glyph name="gamepad" className="h-5 w-5" />
            <span className="hidden sm:inline">{t("Ігри")}</span>
          </button>
          <Link
            to="/watch"
            search={{ film: undefined }}
            className="paper-card flex h-12 min-w-11 items-center justify-center gap-1 px-2 text-sm font-bold sm:px-3"
            aria-label={t("Мультики")}
          >
            <Glyph name="screen" className="h-5 w-5" />
            <span className="hidden sm:inline">{t("Мультики")}</span>
          </Link>
          <Link
            to="/helper"
            className="paper-card flex h-12 min-w-11 items-center justify-center gap-1 px-2 text-sm font-bold sm:px-3"
            aria-label={t("Розкажи, як ти почуваєшся")}
          >
            <Glyph name="chat" className="h-5 w-5" />
            <span className="hidden sm:inline">{t("Розкажи")}</span>
          </Link>
          <Link
            to="/settings"
            className="paper-card flex h-12 min-w-11 items-center justify-center px-2 sm:px-3"
            aria-label={t("Налаштування")}
          >
            <Settings2 className="h-5 w-5" />
          </Link>
        </div>
      </header>

      <nav aria-label={t("Місця світу")} className="relative z-10 min-h-[92rem] flex-1">
        {PLACES.map((p, idx) => {
          const i = PLACE_SLOTS[idx] ?? idx;
          const spot = itemAtOr(SPOTS, i, [28, 2]);
          return (
            <Link
              key={p.id}
              to={p.to}
              className="group absolute flex min-h-11 min-w-11 -translate-x-1/2 flex-col items-center justify-center animate-fade-up"
              style={{
                left: `${spot[0]}%`,
                top: `${spot[1]}%`,
                animationDelay: `${i * 80}ms`,
              }}
            >
              <span className="flex flex-col items-center">
                <span className="relative h-20 w-20 overflow-hidden rounded-full border-4 border-paper shadow-lift transition-transform duration-(--dur-base) ease-(--ease-enter) group-hover:scale-110 group-active:scale-95 sm:h-24 sm:w-24">
                  <img src={p.image} alt="" className="h-full w-full object-cover" loading="lazy" />
                </span>
                <span className="paper-card mt-1 whitespace-nowrap px-3 py-1 text-xs font-extrabold">
                  {t(p.name)}
                </span>
              </span>
            </Link>
          );
        })}
        {EXTRAS.map((e) => (
          <Link
            key={e.to}
            to={e.to}
            className="group absolute flex min-h-11 min-w-11 -translate-x-1/2 flex-col items-center animate-fade-up"
            style={{
              left: `${itemAtOr(SPOTS, e.pos, [28, 2])[0]}%`,
              top: `${itemAtOr(SPOTS, e.pos, [28, 2])[1]}%`,
            }}
          >
            <span className="relative h-14 w-14 overflow-hidden rounded-full border-4 border-honey shadow-lift transition-transform duration-(--dur-base) ease-(--ease-enter) group-hover:scale-110 group-active:scale-95 sm:h-16 sm:w-16">
              <img
                src={placeImage(e.img)}
                alt=""
                className="h-full w-full object-cover"
                loading="lazy"
              />
            </span>
            <span className="paper-card mt-1 whitespace-nowrap px-2 py-0.5 text-xs font-extrabold">
              {t(e.label)}
            </span>
          </Link>
        ))}
      </nav>
      <section
        aria-labelledby="quests-title"
        className="relative z-10 mx-auto w-full max-w-3xl px-4 pb-8"
      >
        <h2
          id="quests-title"
          className="paper-card mx-auto mb-3 w-fit px-4 py-1 font-display text-xl font-bold"
        >
          {t("Нові пригоди")}
        </h2>
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {QUEST_IDS.map((id) => {
            const q = QUESTS[id];
            return (
              <li key={id}>
                <Link
                  to={`/${id}`}
                  className="paper-card group flex h-full flex-col overflow-hidden transition hover:-translate-y-0.5 focus-visible:ring-4 focus-visible:ring-ring"
                >
                  <img
                    src={placeImage(q.img)}
                    alt=""
                    loading="lazy"
                    className="aspect-[4/3] w-full object-cover"
                  />
                  <span className="p-3">
                    <span className="block font-extrabold leading-tight">{t(q.title)}</span>
                    <span className="mt-1 block text-sm text-muted-foreground">{t(q.blurb)}</span>
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      </section>
      <section
        aria-labelledby="grown-ups-title"
        className="relative z-10 mx-auto w-full max-w-3xl px-4 pb-8"
      >
        {/* The resource directory is for adults, so its door is labelled in their words. */}
        <Link
          to="/resources"
          className="paper-card flex min-h-16 items-center gap-3 p-4 transition active:scale-[0.98]"
        >
          <Glyph name="book" className="h-9 w-9 shrink-0" />
          <span className="min-w-0 flex-1">
            <span id="grown-ups-title" className="block font-display text-lg font-bold">
              {t("Ресурси для батьків")}
            </span>
            <span className="block text-sm text-muted-foreground">
              {t("Поради, гарячі лінії та книжки для батьків і опікунів.")}
            </span>
          </span>
          <ChevronRight className="h-5 w-5 shrink-0 opacity-50" aria-hidden />
        </Link>
      </section>
      {askGames && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="games-consent-title"
          className="fixed inset-0 z-50 flex items-end justify-center bg-ink/50 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:items-center"
        >
          <div className="paper-card w-full max-w-sm p-5 text-center">
            <h2 id="games-consent-title" className="font-display text-2xl font-bold">
              {t("Спершу спитай дорослого")}
            </h2>
            <p className="mt-2 text-base">{t("Дорослий, чи можна дитині зараз пограти в ігри?")}</p>
            <div className="mt-4 flex flex-col gap-2">
              <Btn onClick={() => navigate({ to: "/games" })}>{t("Так, можна грати")}</Btn>
              <Btn variant="soft" onClick={() => setAskGames(false)}>
                {t("Не зараз")}
              </Btn>
            </div>
          </div>
        </div>
      )}
      <BottomNav />
    </div>
  );
}
