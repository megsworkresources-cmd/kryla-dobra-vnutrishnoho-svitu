import { registerOfflineApp } from "@/lib/pwa-register";
import { TouchSparkles } from "@/components/TouchSparkles";
import { PLACES } from "@/content/places";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  useLocation,
  Link,
  createRootRouteWithContext,
  useRouter,
  HeadContent,
  Scripts,
  type ErrorComponentProps,
} from "@tanstack/react-router";
import { useEffect, type ReactNode } from "react";

import appCss from "../styles.css?url";
import { reportLovableError } from "../lib/lovable-error-reporting";
import {
  CLIENT_ERROR_BEACON_PATH,
  chunkRecoveryScript,
  reportClientError,
} from "../lib/client-error-beacon";
import {
  ambientFor,
  playAmbient,
  sfx,
  unlockAudio,
  stopAmbient,
  stopSoundscape,
  syncVolume,
} from "@/lib/audio";
import { markVisit, useStore } from "../lib/store";
import { initialLang, rememberLang } from "@/lib/lang-preference";
import { t, useT } from "@/lib/i18n";
import { supabase } from "@/integrations/supabase/client";
import { authTransition, RECOVERY_KEY } from "@/lib/caregiver-session";
import { safeReturnPath } from "@/lib/caregiver-guard";
import { stopSpeaking, syncSpeechVolume, unlockSpeech } from "@/lib/speak";
import { canonicalHref, SITE_URL } from "@/content/site-url";

function NotFoundComponent() {
  const t = useT();
  return (
    <div className="flex min-h-dvh items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-7xl font-bold text-foreground">404</h1>
        <h2 className="mt-4 text-xl font-semibold text-foreground">{t("Такої сторінки немає")}</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          {t("Здається, ця стежка нікуди не веде.")}
        </p>
        <div className="mt-6">
          <Link
            to="/"
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            {t("На початок")}
          </Link>
        </div>
      </div>
    </div>
  );
}

function ErrorComponent({ error, reset }: ErrorComponentProps) {
  const t = useT();
  console.error(error);
  const router = useRouter();
  useEffect(() => {
    reportLovableError(error, { boundary: "tanstack_root_error_component" });
    // The document still answered 200, so nothing outside this browser can see it.
    reportClientError("render", router.state.matches.at(-1)?.routeId ?? null);
  }, [error, router]);

  return (
    <div className="flex min-h-dvh items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-xl font-semibold tracking-tight text-foreground">
          {t("Щось пішло не так")}
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {t("Спробуй ще раз або повернися на початок.")}
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <button
            onClick={() => {
              router.invalidate();
              reset();
            }}
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            {t("Спробувати ще")}
          </button>
          <a
            href="/"
            className="inline-flex items-center justify-center rounded-md border border-input bg-background px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-accent"
          >
            {t("На початок")}
          </a>
        </div>
      </div>
    </div>
  );
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1, viewport-fit=cover" },
      { name: "theme-color", content: "#f7f1e3" },
      { name: "apple-mobile-web-app-capable", content: "yes" },
      { name: "mobile-web-app-capable", content: "yes" },
      { name: "apple-mobile-web-app-status-bar-style", content: "default" },
      { name: "apple-mobile-web-app-title", content: "Тихе Місце" },
      { title: "Тихе Місце" },
      {
        name: "description",
        content: "Чарівний світ для дітей, де можна пізнавати почуття, дихати й заспокоюватися.",
      },
      { property: "og:type", content: "website" },
      { property: "og:site_name", content: "Тихе Місце" },
      { property: "og:locale", content: "uk_UA" },
      { property: "og:image", content: `${SITE_URL}/og.jpg` },
      { property: "og:image:width", content: "1392" },
      { property: "og:image:height", content: "752" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:image", content: `${SITE_URL}/og.jpg` },
    ],
    links: [
      { rel: "stylesheet", href: appCss },
      { rel: "icon", href: "/favicon.png", type: "image/png" },
      { rel: "manifest", href: "/manifest.webmanifest" },
      { rel: "apple-touch-icon", href: "/apple-touch-icon.png" },
    ],
    // Reload once when the browser can't load app files a newer publish replaced, and —
    // in a real build — report it: a chunk that fails means this app never booted. The
    // endpoint is an attribute on this element (every key but `children` becomes one), so
    // the script itself carries no data, and dev leaves the attribute off.
    scripts: [
      {
        ...(import.meta.env.PROD ? { "data-beacon": CLIENT_ERROR_BEACON_PATH } : {}),
        children: chunkRecoveryScript(),
      },
    ],
  }),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

function RootShell({ children }: { children: ReactNode }) {
  return (
    <html lang={initialLang() ?? "uk"}>
      <head>
        {/*
          The hero heading paints in Philosopher 700, and both subsets load on every
          page. These are written here rather than in `head().links` because the
          router orders font preloads after the stylesheet and every modulepreload,
          which makes them too late to help. Keep this list to the faces used above
          the fold: extra preloads compete with the stylesheet for bandwidth.
        */}
        <link
          rel="preload"
          href="/fonts/philosopher-700-cyrillic.woff2"
          as="font"
          type="font/woff2"
          crossOrigin="anonymous"
        />
        <link
          rel="preload"
          href="/fonts/philosopher-700-latin.woff2"
          as="font"
          type="font/woff2"
          crossOrigin="anonymous"
        />
        {/*
          The device store is read after hydration, so a child who chose the larger
          text settings watched the hero rearrange once it loaded. This runs before the
          first paint and sets the same attribute the root effect sets after mount, so
          the markup and the stylesheet agree from the start. Values match `textSize`
          in store.ts; anything else is left to the effect.
        */}
        <script
          dangerouslySetInnerHTML={{
            __html:
              'try{var s=JSON.parse(localStorage.getItem("tyhe-mistse-v1")||"{}");if(s.textSize==="large"||s.textSize==="xl")document.documentElement.setAttribute("data-text",s.textSize)}catch(e){}',
          }}
        />
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();
  const router = useRouter();
  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((event) => {
      const transition = authTransition(event);
      if (!transition.invalidate) return;
      // Do not call Auth again inside its synchronous subscriber (SDK lock).
      if (transition.recovery) {
        try {
          sessionStorage.setItem(RECOVERY_KEY, "1");
        } catch {
          /* optional storage */
        }
        window.dispatchEvent(new Event("caregiver-recovery"));
      }
      if (transition.signedOut) {
        try {
          sessionStorage.removeItem(RECOVERY_KEY);
        } catch {
          /* optional storage */
        }
      }
      setTimeout(() => {
        const location = router.state.location;
        if (transition.recovery && location.pathname !== "/reset-password") {
          void router.navigate({ to: "/reset-password", replace: true });
        } else if (event === "SIGNED_IN" && location.pathname === "/caregiver-login") {
          const params = new URLSearchParams(location.searchStr);
          void router.navigate({
            to: safeReturnPath(params.get("next") ?? params.get("redirect")) as never,
            replace: true,
          });
        }
        if (transition.signedOut) {
          void queryClient.cancelQueries().then(() => {
            queryClient.clear();
            void router.invalidate();
          });
        } else {
          void router.invalidate();
          if (transition.refetch) void queryClient.invalidateQueries();
        }
      }, 0);
    });
    return () => data.subscription.unsubscribe();
  }, [queryClient, router]);
  const reduce = useStore((s) => s.reduceMotion);
  const textSize = useStore((s) => s.textSize);
  const music = useStore((s) => s.sound && s.music);
  const volume = useStore((s) => s.volume);
  const sound = useStore((s) => s.sound);
  const voiceVolume = useStore((s) => s.voiceVolume);
  const voice = useStore((s) => s.voice);
  const musicVolume = useStore((s) => s.musicVolume);
  const effectsVolume = useStore((s) => s.effectsVolume);
  const musicStyle = useStore((s) => s.musicStyle);
  const lang = useStore((s) => s.lang);
  const { pathname } = useLocation();
  useEffect(() => {
    registerOfflineApp();
  }, []);
  useEffect(() => {
    document.documentElement.classList.toggle("reduce-motion", reduce);
  }, [reduce]);
  useEffect(() => {
    document.documentElement.dataset["text"] = textSize;
  }, [textSize]);
  useEffect(() => {
    document.documentElement.lang = lang;
    // Carry the choice to the server so the next page load is already in this language.
    rememberLang(lang);
  }, [lang]);
  useEffect(syncSpeechVolume, [sound, voice, volume, voiceVolume]);
  useEffect(syncVolume, [sound, volume, musicVolume, effectsVolume]);
  // Stop the page we are leaving. This has to be a cleanup: a new page's characters
  // start their line while it mounts, and a plain effect would cut them off.
  useEffect(() => () => stopSpeaking(), [pathname]);
  // A chosen nature sound belongs to its activity, not to the next page.
  useEffect(() => () => stopSoundscape(), [pathname]);
  // Audio only starts after the first touch (browser autoplay rules), then follows the page.
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      unlockAudio();
      unlockSpeech();
      playAmbient(ambientFor(window.location.pathname));
      const el = (e.target as HTMLElement).closest("a,button");
      if (el && !el.closest("[data-no-tap]")) sfx("tap");
    };
    window.addEventListener("pointerdown", onDown, true);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Enter" || e.key === " ") {
        unlockAudio();
        unlockSpeech();
        playAmbient(ambientFor(window.location.pathname));
      }
    };
    window.addEventListener("keydown", onKey, true);
    // iOS Safari only grants audio permission on touchend/click, not pointerdown.
    const onActivate = () => {
      unlockAudio();
      unlockSpeech();
      playAmbient(ambientFor(window.location.pathname));
    };
    window.addEventListener("touchend", onActivate, true);
    window.addEventListener("click", onActivate, true);
    const onVisibility = () => {
      if (document.hidden) {
        stopSpeaking();
        stopAmbient();
        stopSoundscape();
      } else playAmbient(ambientFor(window.location.pathname));
    };
    document.addEventListener("visibilitychange", onVisibility);
    const onExit = () => {
      stopSpeaking();
      stopAmbient();
      stopSoundscape();
    };
    window.addEventListener("pagehide", onExit);
    return () => {
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("touchend", onActivate, true);
      window.removeEventListener("click", onActivate, true);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", onExit);
    };
  }, []);
  useEffect(() => {
    playAmbient(music ? ambientFor(pathname) : null);
  }, [pathname, music, musicStyle]);
  // A page sound belongs to navigation, not to moving a volume slider.
  useEffect(() => {
    sfx("page");
  }, [pathname]);
  useEffect(() => {
    const seg = pathname.split("/")[1];
    if (seg && PLACES.some((p) => p.id === seg)) markVisit(seg);
  }, [pathname]);

  return (
    <QueryClientProvider client={queryClient}>
      {/*
        Self-referencing canonical for the page being shown. React hoists the tag into
        <head> and updates it when `pathname` changes, so no route needs its own entry;
        absoluteUrl follows VITE_SITE_URL, so choosing the final domain is one build value.
      */}
      <link rel="canonical" href={canonicalHref(pathname)} />
      <main>
        <Outlet />
      </main>
      <TouchSparkles />
    </QueryClientProvider>
  );
}
