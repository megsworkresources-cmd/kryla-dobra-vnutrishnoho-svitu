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
    <div className="hero-home relative flex min-h-[max(100svh,54rem)] flex-col overflow-hidden bg-paper">
      {/* Full-bleed behind the copy on phones and portrait tablets. Any window wider
          than it is tall splits the hero (see the aspect-ratio block in styles.css),
          so cropping the portrait painting can no longer zoom her face under the copy. */}
      <div className="hero-art absolute inset-0">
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
        <div className="hero-veil absolute inset-0 veil-home" aria-hidden />
        <div className="hero-veil absolute inset-0 veil-top" aria-hidden />
        <div
          className="hero-seam absolute inset-y-0 left-0 hidden w-24 bg-gradient-to-r from-paper to-transparent"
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
      <div className="hero-copy relative z-10 flex flex-1 flex-col">
        <div className="hero-copy-top px-6 pt-20 text-center animate-fade-up">
          <h1 className="hero-title font-display text-4xl font-bold text-ink min-[380px]:text-6xl sm:text-7xl">
            {t("Тихе Місце")}
          </h1>
          <p className="mt-3 font-display text-xl font-semibold text-ink sm:text-2xl">
            {t("Тут ти можеш бути собою")}
          </p>
        </div>
        <div className="hero-copy-bottom mt-auto px-6 pb-4 text-center animate-fade-up">
          <p className="hero-blurb mx-auto max-w-sm rounded-2xl bg-paper/85 px-4 py-3 text-base font-semibold leading-relaxed text-ink backdrop-blur-sm">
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
          <div className="hero-install mx-auto mt-3 max-w-sm">
            <AddToHomeScreen />
          </div>
        </div>
      </div>
      <BottomNav />
    </div>
  );
}
