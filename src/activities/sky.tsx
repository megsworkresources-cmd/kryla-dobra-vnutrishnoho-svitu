import { CharacterSay } from "@/components/Character";
import { useEffect, useRef, useState } from "react";
import { Pause, Play, SkipBack, SkipForward } from "lucide-react";
import night from "@/assets/night.webp";
import { Btn, DoneCard } from "@/components/Scene";
import { Guided } from "@/components/Activity";
import { StoryFilm } from "@/components/StoryFilm";
import { Glyph, type GlyphName } from "@/components/Glyph";
import { SKY_MEDIA } from "@/content/story-media";
import { markDone, useStore } from "@/lib/store";
import { speak, stopSpeaking } from "@/lib/speak";
import { useT } from "@/lib/i18n";
import {
  chime,
  playSoundscape,
  sfx,
  stopSoundscape,
  useAudioUnlocked,
  useSoundscape,
} from "@/lib/audio";
import { CHARACTERS, castFor } from "@/content/characters";

const FIREFLIES = [
  [12, 30],
  [30, 55],
  [48, 22],
  [64, 48],
  [80, 30],
  [88, 62],
] as const;

const STORIES: Record<string, string[]> = {
  lantern: [
    "Під великим соняшником сидів їжачок і тримав маленький ліхтарик.",
    "Він пішов стежкою поміж соняшників — і зустрів білочку та білого зайчика.",
    "Далі стежка привела його до містка, де чекала дівчинка в жовтій спідничці.",
    "Дівчинка обійняла їжачка. Навколо них засвітилися світлячки.",
    "Над долиною з вітряком запалали зорі. Ліхтарик світив тихо й рівно.",
  ],
  bridge: [
    "Через струмок лежала стара колода.",
    "З одного боку стояв їжачок із ліхтариком.",
    "З другого боку чекала руда білочка.",
    "Вони ступили на колоду — крок за кроком.",
    "Зустрілися посередині й усміхнулися.",
  ],
  seed: [
    "У зеленому полі ріс високий соняшник.",
    "Дівчинка з довгою косою підійшла й сіла поруч із ним.",
    "Небо стало рожевим, і соняшник засвітився теплим світлом.",
    "Прийшла дівчинка в синій куртці, і вони обійняли соняшник разом.",
    "Увечері над селом і вітряком дві подружки дивилися на поле соняшників.",
  ],
  rain: [
    "Лисичка сиділа на підвіконні й дивилася на дощ.",
    "За вікном було сіро, а в кімнаті тихо.",
    "Прийшов ведмедик із картатою ковдрою.",
    "Він загорнув лисичку й сів поруч.",
    "Вони пили теплий чай і слухали дощ.",
  ],
  sleep: [
    "Повний місяць світив над галявиною.",
    "Дві подружки сиділи на ковдрі серед квітів.",
    "Вони махали рукою зорям і всміхалися.",
    "Потім притулилися плечима й заплющили очі.",
    "Світлячки світили тихо. Долина засинала.",
  ],
};

/** Floating things for each story scene, like the cartoons. */
const STORY_FX: Record<string, string[][]> = {
  lantern: [
    ["💡", "🌲"],
    ["💨", "💡"],
    ["🐰", "🌲", "✨"],
    ["💡", "🐰", "👣"],
    ["💡", "💛", "✨"],
  ],
  bridge: [
    ["🦔", "💧", "🐿️"],
    ["🌿", "🍂", "💢"],
    ["🐿️", "💬"],
    ["🍂", "🌿", "🦔"],
    ["🌉", "💛", "✨"],
  ],
  seed: [
    ["🌻", "🌰"],
    ["💨", "🌰"],
    ["🌰", "🕊️", "🏡"],
    ["🌱", "💧"],
    ["🌻", "☀️", "✨"],
  ],
  rain: [
    ["🌧️", "🦊"],
    ["🪟", "🦊", "💧"],
    ["🐻", "🧣"],
    ["🍵", "🌧️"],
    ["🌤️", "🦊", "🐻"],
  ],
  sleep: [
    ["🌅", "⛰️"],
    ["🕊️", "🌻"],
    ["✨", "🦗", "🎶"],
    ["🌙", "💤"],
    ["🌙", "⭐", "💤"],
  ],
};
const STAR_NOTES = [523, 587, 659, 784, 880, 1047];
const EMPTY_SCENES: string[] = [];

/** Recorded story playback with app-owned narration, captions and optional controls. */
export function Story({ id }: { id: keyof typeof STORIES }) {
  const t = useT();
  const scenes = STORIES[id] ?? EMPTY_SCENES;
  const voice = useStore((s) => s.voice && s.sound);
  const audioReady = useAudioUnlocked();
  const [i, setI] = useState(0);
  const [playing, setPlaying] = useState(false);
  const filmStart = useRef<(() => void) | null>(null);
  const [t2, setT] = useState(0);
  const [done, setDone] = useState(false);
  useEffect(() => {
    const pauseWhenHidden = () => {
      if (document.hidden) setPlaying(false);
    };
    document.addEventListener("visibilitychange", pauseWhenHidden);
    return () => document.removeEventListener("visibilitychange", pauseWhenHidden);
  }, []);
  const effects = useRef<ReturnType<typeof setTimeout>[]>([]);
  useEffect(() => () => effects.current.forEach(clearTimeout), []);
  const [lit, setLit] = useState<number[]>([]);
  const [hop, setHop] = useState<string | null>(null);
  const fx = STORY_FX[id]?.[i] ?? ["✨"];
  const narrator = CHARACTERS[castFor("sky")[i % 2] ?? "solomiya"];
  const film = SKY_MEDIA[id];
  const len = Math.max(6, Math.round((scenes[i]?.length ?? 0) / 14));
  const finish = () => {
    setPlaying(false);
    stopSpeaking();
    markDone(`sky-${id}`);
    setDone(true);
  };
  const fin = useRef(finish);
  fin.current = finish;
  useEffect(() => {
    if (!playing || film) return;
    const timer = window.setInterval(() => setT((x) => x + 0.25), 250);
    return () => window.clearInterval(timer);
  }, [playing, film]);
  useEffect(() => {
    if (film || t2 < len) return;
    if (i >= scenes.length - 1) fin.current();
    else {
      setI(i + 1);
      setT(0);
    }
  }, [film, t2, len, i, scenes.length]);

  /** With footage, each caption holds exactly as long as its part of the recording. */
  const followFilm = (fraction: number) => {
    if (!film || done) return;
    const next = Math.min(scenes.length - 1, Math.floor(fraction * scenes.length));
    if (next !== i) {
      setI(next);
      setT(0);
    } else if (fraction > 0.995) fin.current();
  };
  useEffect(() => {
    if (playing && voice && audioReady && scenes[i]) speak(t(scenes[i]));
    return stopSpeaking;
  }, [i, playing, voice, audioReady, scenes, t]);
  if (done)
    return (
      <DoneCard
        night
        text={t("Казка закінчилась. Вона залишиться з тобою.")}
        again={() => {
          setI(0);
          setT(0);
          setDone(false);
          setLit([]);
          setHop(null);
        }}
      />
    );
  const go = (n: number) => {
    setI(Math.min(Math.max(n, 0), scenes.length - 1));
    setT(0);
  };
  return (
    <div className="space-y-4">
      <div
        className="night-card relative overflow-hidden p-0"
        role="region"
        aria-label={t("Відео-казка")}
      >
        <div className="relative aspect-[4/3] overflow-hidden">
          {film ? (
            <StoryFilm
              src={film}
              poster={night}
              playing={playing}
              onPause={() => setPlaying(false)}
              startAt={i / Math.max(1, scenes.length)}
              onProgress={followFilm}
              startRef={filmStart}
            />
          ) : (
            <img
              key={i}
              src={night}
              alt=""
              className={`h-full w-full object-cover ${playing ? "animate-kenburns" : ""}`}
              style={{ objectPosition: `${20 + i * 15}% 50%` }}
            />
          )}
          {!film &&
            [10, 30, 55, 72, 88].map((l, k) => (
              <span
                key={l}
                className="absolute h-1.5 w-1.5 rounded-full bg-moon animate-twinkle"
                style={{ left: `${l}%`, top: `${8 + k * 6}%`, animationDelay: `${k * 0.5}s` }}
                aria-hidden
              />
            ))}
          {!film &&
            FIREFLIES.map(([x, y], k) => {
              const on = lit.includes(k);
              return (
                <button
                  key={k}
                  type="button"
                  aria-label={t("Засвітити світлячка")}
                  aria-pressed={on}
                  onClick={() => {
                    if (!on) {
                      chime(STAR_NOTES[lit.length % STAR_NOTES.length] ?? 523);
                      if (lit.length + 1 === FIREFLIES.length)
                        [523, 659, 784, 1047, 1319].forEach((f, j) =>
                          effects.current.push(setTimeout(() => chime(f), 250 + j * 130)),
                        );
                      setLit([...lit, k]);
                    } else sfx("select");
                  }}
                  className="absolute flex h-11 w-11 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full"
                  style={{ left: `${x}%`, top: `${y}%` }}
                >
                  <span
                    className={`block rounded-full ${on ? "h-4 w-4 bg-honey shadow-lift animate-glow-on" : "h-2.5 w-2.5 bg-moon/60 animate-twinkle"}`}
                  />
                </button>
              );
            })}
          {!film &&
            fx.map((g, k) => {
              const key = `${i}-${k}`;
              return (
                <button
                  key={key}
                  type="button"
                  aria-label={t("Торкнутися")}
                  onClick={() => {
                    setHop(key);
                    chime(STAR_NOTES[(k + i) % STAR_NOTES.length] ?? 523);
                    effects.current.push(setTimeout(() => setHop(null), 600));
                  }}
                  className={`absolute flex h-14 w-14 items-center justify-center text-4xl drop-shadow-lg ${hop === key ? "animate-pop" : "animate-float"}`}
                  style={{
                    left: `${35 + k * 22}%`,
                    top: `${45 + (k % 2) * 18}%`,
                    animationDelay: `${k * 0.7}s`,
                  }}
                >
                  <Glyph
                    emoji={g}
                    className={`h-10 w-10 drop-shadow-lg ${hop === key ? "animate-wiggle" : ""}`}
                  />
                </button>
              );
            })}
          {!film && lit.length === FIREFLIES.length && (
            <svg
              className="pointer-events-none absolute inset-0 h-full w-full"
              viewBox="0 0 100 100"
              preserveAspectRatio="none"
              aria-hidden
            >
              <polyline
                points={FIREFLIES.map(([x, y]) => `${x},${y}`).join(" ")}
                fill="none"
                stroke="var(--honey)"
                strokeWidth="0.6"
                strokeDasharray="2 1.5"
                className="animate-fade-up"
              />
            </svg>
          )}
          {!film && (
            <img
              key={`n${i}`}
              src={narrator.image}
              alt={t(narrator.name)}
              className={`absolute bottom-1 left-2 h-28 w-auto drop-shadow-lg sm:h-36 ${playing ? "animate-talk" : "animate-pop"}`}
            />
          )}
        </div>
        <p
          key={`t${i}`}
          className="min-h-28 animate-fade-up px-5 pt-4 text-lg leading-relaxed"
          aria-live="polite"
        >
          {t(scenes[i] ?? "")}
        </p>
        <div className="flex gap-1 p-3" aria-hidden>
          {scenes.map((_, k) => (
            <span key={k} className="h-1.5 flex-1 overflow-hidden rounded-full bg-dusk">
              <span
                className="block h-full bg-honey transition-all"
                style={{ width: k < i ? "100%" : k === i ? `${(t2 / len) * 100}%` : "0%" }}
              />
            </span>
          ))}
        </div>
      </div>
      <div className="flex items-center justify-center gap-2">
        <Btn
          variant="soft"
          aria-label={t("Попередня сцена")}
          onClick={() => go(i - 1)}
          disabled={i === 0}
        >
          <SkipBack size={20} />
        </Btn>
        <Btn
          variant="honey"
          onClick={() => {
            const next = !playing;
            setPlaying(next);
            // Start inside the tap, or Safari drops the play() and the film stays paused.
            if (next) filmStart.current?.();
          }}
          className="inline-flex items-center gap-2 px-8"
        >
          {playing ? <Pause size={20} /> : <Play size={20} />}
          {playing ? t("Пауза") : t("Дивитися")}
        </Btn>
        <Btn
          variant="soft"
          aria-label={t("Наступна сцена")}
          onClick={() => (i === scenes.length - 1 ? finish() : go(i + 1))}
        >
          <SkipForward size={20} />
        </Btn>
      </div>
      {!film && (
        <p className="text-center text-sm font-bold">
          {lit.length < FIREFLIES.length
            ? t("Торкнись світлячків на картинці: {n} з {m}", {
                n: lit.length,
                m: FIREFLIES.length,
              })
            : t("Усі світлячки світять для тебе ✨")}
        </p>
      )}
      <p className="text-center text-sm opacity-75">
        {t("Сцена {i} з {n}. Увімкни голос у налаштуваннях, щоб казку читали вголос.", {
          i: i + 1,
          n: scenes.length,
        })}
      </p>
    </div>
  );
}

export const Reflect = () => (
  <Guided
    night
    id="sky-reflect"
    ending="Твоя зірочка засвітилась на небі."
    steps={[
      { title: "Згадай свій день", text: "Подумай про сьогодні — без оцінок, просто згадай." },
      {
        title: "Маленька мить",
        text: "Яка мить була теплою або цікавою?",
        options: ["Щось смачне", "Хтось усміхнувся", "Я щось зробив сам", "Просто тиша"],
        response: "Нехай ця мить стане твоєю зірочкою.",
      },
      { title: "Дякую", text: "Кому або чому хочеться сказати «дякую» сьогодні?" },
    ]}
  />
);

type Sound = "rain" | "wind" | "crickets";
export function Sounds() {
  const t = useT();
  const sound = useStore((s) => s.sound);
  const volume = useStore((s) => s.volume);
  const on = useSoundscape();
  const items: [Sound, string, GlyphName][] = [
    ["rain", "Дощ", "rain"],
    ["wind", "Вітер", "wind"],
    ["crickets", "Цвіркуни", "music"],
  ];
  return (
    <div className="space-y-4 text-center">
      <CharacterSay
        who="lihtaryk"
        night
        size="sm"
        mood={on ? "calm" : "talk"}
        action={on ? "settle" : undefined}
        text={t("Обери звук і просто послухай. Можна заплющити очі.")}
      />
      <div className="grid grid-cols-3 gap-3">
        {items.map(([k, label, m]) => (
          <Btn
            key={k}
            disabled={!sound || volume === 0}
            variant={on === k ? "honey" : "soft"}
            aria-pressed={on === k}
            onClick={() => {
              if (on === k) stopSoundscape();
              else {
                playSoundscape(k);
                markDone("sky-sounds");
              }
            }}
            className="flex h-28 min-w-0 flex-col items-center justify-center gap-1 rounded-3xl px-2"
          >
            <Glyph name={m} className="h-9 w-9" />
            {t(label)}
          </Btn>
        ))}
      </div>
      {on && (
        <Btn variant="ghost" onClick={() => stopSoundscape()}>
          {t("Тиша")}
        </Btn>
      )}
    </div>
  );
}
