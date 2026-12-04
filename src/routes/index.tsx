import { createFileRoute, Link } from "@tanstack/react-router";
import welcome from "@/assets/welcome.webp";
import welcome640 from "@/assets/welcome-640.webp";
import welcome900 from "@/assets/welcome-900.webp";
import { AddToHomeScreen } from "@/components/AddToHomeScreen";
import { BottomNav } from "@/components/BottomNav";
import { LangToggle } from "@/components/LangToggle";
import { t, useT } from "@/lib/i18n";
import { SITE_URL } from "@/content/site-url";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: t("Тихе Місце — світ, де можна бути собою") },
      {
        name: "description",
        content: t(
          "Український чарівний світ для дітей 5–13 років: почуття, дихання, казки, творчість і сміливість.",
        ),
      },
      { property: "og:title", content: t("Тихе Місце — світ, де можна бути собою") },
      {
        property: "og:description",
        content: t("Почуття, дихання, казки й творчість для дітей. Без реєстрації, без реклами."),
      },
      { property: "og:type", content: "website" },
      { property: "og:url", content: `${SITE_URL}/` },
      { property: "og:image", content: `${SITE_URL}/og.jpg` },
      { property: "og:image:alt", content: t("Соняшникове поле, біла хатка й річка на світанку") },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:image", content: `${SITE_URL}/og.jpg` },
    ],
  }),
  component: Welcome,
});

function Welcome() {
  const t = useT();
  return (
    <div className="relative flex min-h-[max(100svh,54rem)] flex-col overflow-hidden bg-paper">
      {/* Full-bleed behind the copy on phones. From lg up the portrait artwork is
          its own half, so covering the viewport can no longer zoom the girl's face
          under the headline and the description card. */}
      <div className="absolute inset-0 lg:left-1/2">
        <img
          src={welcome}
          srcSet={`${welcome640} 640w, ${welcome900} 900w, ${welcome} 1088w`}
          sizes="100vw"
          alt={t("Соняшникове поле, біла хатка й річка на світанку")}
          width={1088}
          height={1920}
          fetchPriority="high"
          className="h-full w-full object-cover animate-kenburns"
        />
        <div className="absolute inset-0 veil-home lg:hidden" aria-hidden />
        <div className="absolute inset-0 veil-top lg:hidden" aria-hidden />
        <div
          className="absolute inset-y-0 left-0 hidden w-24 bg-gradient-to-r from-paper to-transparent lg:block"
          aria-hidden
        />
      </div>
      {/* drifting dandelion seeds */}
      <div className="pointer-events-none absolute inset-0" aria-hidden>
        {[12, 38, 64, 80].map((l, i) => (
          <span
            key={l}
            className="absolute h-2 w-2 rounded-full bg-paper/80 animate-float"
            style={{ left: `${l}%`, top: `${18 + i * 9}%`, animationDelay: `${i * 0.8}s` }}
          />
        ))}
      </div>
      <div className="absolute right-3 top-3 z-20">
        <LangToggle />
      </div>
      <div className="relative z-10 flex flex-1 flex-col lg:w-1/2 lg:justify-center">
        <div className="px-6 pt-20 text-center animate-fade-up lg:px-12 lg:pt-0 lg:text-left">
          <h1 className="font-display text-4xl font-bold text-ink min-[380px]:text-6xl sm:text-7xl">
            {t("Тихе Місце")}
          </h1>
          <p className="mt-3 font-display text-xl font-semibold text-ink sm:text-2xl">
            {t("Тут ти можеш бути собою")}
          </p>
        </div>
        <div className="mt-auto px-6 pb-4 text-center animate-fade-up lg:mt-2 lg:px-12 lg:pb-0 lg:text-left">
          <p className="mx-auto max-w-sm rounded-2xl bg-paper/85 px-4 py-3 text-base font-semibold leading-relaxed text-ink backdrop-blur-sm lg:mx-0 lg:max-w-md lg:rounded-none lg:bg-transparent lg:px-0 lg:py-0 lg:text-lg lg:backdrop-blur-none">
            {t(
              "Чарівний світ, де можна відчувати, мріяти, дихати й відпочивати — скільки захочеш.",
            )}
          </p>
          <Link
            to="/world"
            className="mt-5 inline-flex min-h-14 items-center rounded-full bg-primary px-9 text-lg font-extrabold text-primary-foreground shadow-lift transition active:scale-95"
          >
            {t("Увійти у свій світ")}
          </Link>
          <div className="mt-2">
            <Link
              to="/parents"
              className="inline-flex min-h-11 items-center px-2 text-sm font-semibold text-ink underline underline-offset-4"
            >
              {t("Для дорослих")}
            </Link>
          </div>
          <div className="mx-auto mt-3 max-w-sm lg:mx-0">
            <AddToHomeScreen />
          </div>
        </div>
      </div>
      <BottomNav />
    </div>
  );
}
