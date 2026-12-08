import { ReportAi } from "@/components/GrownUpLink";
import { useEffect, useRef, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { BookOpen, Sparkles, Square, Volume2 } from "lucide-react";
import night from "@/assets/night.webp";
import { Btn, Scene } from "@/components/Scene";
import { CharacterSay } from "@/components/Character";
import { MagicStage } from "@/components/MagicStage";
import { StoryPreview } from "@/components/StoryPreview";
import { Glyph } from "@/components/Glyph";
import { CHARACTERS, type CharId } from "@/content/characters";
import { PLACES } from "@/content/places";
import { pageHead } from "@/content/journeys";
import { makeStory } from "@/lib/story.functions";
import { markDone, useStore, type AgeBand } from "@/lib/store";
import { useLang, useT } from "@/lib/i18n";
import { speak, stopSpeaking, useSpeechState } from "@/lib/speak";
import { useServerFn } from "@tanstack/react-start";
import { readyStories, readyStory, type ReadyStoryId } from "@/content/ready-story";
import { composedStory } from "@/content/story-builder";

export const Route = createFileRoute("/story")({
  head: () =>
    pageHead("Казка для мене", "Обери друга, місце й настрій — і казка складеться саме для тебе."),
  component: StoryCompanion,
});

const AGE_ASK: Record<AgeBand, "5-7" | "8-10" | "11-13"> = {
  young: "5-7",
  mid: "8-10",
  older: "11-13",
};
const FEELINGS = [
  ["calm", "Хочу спокою", "🌙"],
  ["sad", "Мені сумно", "💧"],
  ["worried", "Я хвилююся", "☁️"],
  ["angry", "Я злюся", "🔥"],
  ["proud", "Я пишаюся собою", "🌻"],
  ["curious", "Мені цікаво", "✨"],
] as const;
type Feeling = (typeof FEELINGS)[number][0];
type StoryPlace = "garden" | "forest" | "meadow" | "clouds" | "sky" | "studio" | "path" | "safe";
const isStoryPlace = (id: string): id is StoryPlace =>
  ["garden", "forest", "meadow", "clouds", "sky", "studio", "path", "safe"].includes(id);
type Story = {
  title: string;
  scenes: { text: string }[];
  closing: string;
  /** Which provider wrote it; absent on ready-made and app-written stories. */
  writer?: "anthropic" | "openai";
};

function Choice({
  selected,
  onClick,
  children,
  label,
}: {
  selected: boolean;
  onClick: () => void;
  children: React.ReactNode;
  label: string;
}) {
  return (
    <Btn
      variant="soft"
      aria-label={label}
      aria-pressed={selected}
      onClick={onClick}
      className={`min-h-12 rounded-2xl bg-secondary px-3 py-2 text-sm font-bold text-secondary-foreground transition active:scale-95 ${selected ? "ring-4 ring-ring" : ""}`}
    >
      {children}
    </Btn>
  );
}

function StoryCompanion() {
  const t = useT();
  const lang = useLang();
  const age = useStore((s) => s.age);
  const [who, setWho] = useState<CharId>("solomiya");
  const [place, setPlace] = useState<StoryPlace>("sky");
  const [feeling, setFeeling] = useState<Feeling>("calm");
  const [story, setStory] = useState<Story | null>(null);
  const [loading, setLoading] = useState(false);
  const [source, setSource] = useState<"ai" | "ready" | "app">("ai");
  const [hasRead, setHasRead] = useState(false);
  const [preparedOpen, setPreparedOpen] = useState(false);
  const request = useRef(0);
  const told = useRef(0);
  const inFlight = useRef(false);
  const createStory = useServerFn(makeStory);
  const speech = useSpeechState();
  const speaking = speech === "loading" || speech === "playing";
  const feelingIcon = FEELINGS.find(([id]) => id === feeling)?.[2] ?? "✨";

  useEffect(
    () => () => {
      request.current += 1;
      stopSpeaking();
    },
    [],
  );

  const show = (next: Story, from: "ai" | "app") => {
    setSource(from);
    setStory(next);
    setHasRead(false);
    markDone("story");
  };

  const generate = async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setPreparedOpen(false);
    const mine = ++request.current;
    const variant = told.current++;
    stopSpeaking();
    setLoading(true);
    try {
      const res = await createStory({ data: { who, place, feeling, age: AGE_ASK[age], lang } });
      if (mine !== request.current) return;
      // The app can always write a story itself, so creating one never dead-ends.
      show(
        res.ok ? res.story : composedStory({ who, place, feeling, lang, variant }),
        res.ok ? "ai" : "app",
      );
    } catch {
      if (mine === request.current)
        show(composedStory({ who, place, feeling, lang, variant }), "app");
    } finally {
      inFlight.current = false;
      if (mine === request.current) setLoading(false);
    }
  };

  const reset = () => {
    request.current += 1;
    stopSpeaking();
    setStory(null);
    setSource("ai");
    setHasRead(false);
    setLoading(false);
    setPreparedOpen(false);
  };
  const openPrepared = (id: ReadyStoryId) => {
    request.current += 1;
    stopSpeaking();
    setLoading(false);
    setSource("ready");
    setHasRead(false);
    setPreparedOpen(false);
    setStory(readyStory(lang, id));
  };

  return (
    <Scene image={night} night title="Казка для мене" back="/world">
      <div className="space-y-4">
        <CharacterSay
          who={who}
          night
          mood="listen"
          size="md"
          autoSpeak={false}
          text={
            story
              ? t("Ось історія, яку ми створили разом. Можна читати в своєму темпі.")
              : t("Обери друга, чарівне місце й настрій. Я допоможу скласти нову казку!")
          }
        />

        {!story ? (
          <>
            <StoryPreview place={place} icon={feelingIcon} />
            <div className="paper-card space-y-5 p-5 text-card-foreground">
              <fieldset>
                <legend className="font-display text-xl font-bold">
                  {t("1. Хто буде героєм?")}
                </legend>
                {/* Cards widen instead of squeezing the name: three across normally,
                    two when 320px or the xl text size leaves too little room. */}
                <div className="mt-2 grid grid-cols-[repeat(auto-fit,minmax(5.25rem,1fr))] gap-2 sm:grid-cols-6">
                  {(Object.keys(CHARACTERS) as CharId[]).map((id) => (
                    <Choice
                      key={id}
                      selected={who === id}
                      onClick={() => setWho(id)}
                      label={t("Обрати {n}", { n: t(CHARACTERS[id].name) })}
                    >
                      {/* Avatar above the name, not beside it: in a 3-column grid the
                          56px picture left the truncating label as little as 10px wide,
                          so names showed up as «С…». The label now wraps instead. */}
                      <span className="flex w-full min-w-0 flex-col items-center">
                        <img
                          loading="lazy"
                          decoding="async"
                          src={CHARACTERS[id].image}
                          alt=""
                          className="h-14 w-14 shrink-0 object-contain"
                        />
                        <span className="mt-1 block w-full break-words text-center text-xs leading-tight">
                          {t(CHARACTERS[id].name)}
                        </span>
                      </span>
                    </Choice>
                  ))}
                </div>
              </fieldset>
              <fieldset>
                <legend className="font-display text-xl font-bold">{t("2. Куди вирушимо?")}</legend>
                <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {PLACES.map((p) => (
                    <Choice
                      key={p.id}
                      selected={place === p.id}
                      onClick={() => {
                        if (isStoryPlace(p.id)) setPlace(p.id);
                      }}
                      label={t("Обрати місце: {n}", { n: t(p.name) })}
                    >
                      <span className="block leading-tight">{t(p.name)}</span>
                    </Choice>
                  ))}
                </div>
              </fieldset>
              <fieldset>
                <legend className="font-display text-xl font-bold">
                  {t("3. Який настрій у казки?")}
                </legend>
                <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {FEELINGS.map(([id, label, icon]) => (
                    <Choice
                      key={id}
                      selected={feeling === id}
                      onClick={() => setFeeling(id)}
                      label={t("Обрати настрій: {n}", { n: t(label) })}
                    >
                      <Glyph emoji={icon} className="mr-1 h-5 w-5 shrink-0" />
                      {t(label)}
                    </Choice>
                  ))}
                </div>
              </fieldset>
              <p className="rounded-2xl bg-secondary p-3 text-sm text-secondary-foreground">
                {t(
                  "Коли казкар доступний, до Claude або OpenAI надсилаються лише твій вік, мова й три вибори вище. Без імені, власних слів і збереження казки. Інакше казка складається на пристрої.",
                )}
              </p>
              <Btn onClick={() => void generate()} disabled={loading} className="w-full">
                <span className="inline-flex items-center gap-2">
                  <Sparkles className="h-5 w-5" />
                  {loading ? t("Казка складається…") : t("Створити мою казку")}
                </span>
              </Btn>
              <Btn
                variant="soft"
                onClick={() => setPreparedOpen((open) => !open)}
                aria-pressed={preparedOpen}
                className="w-full"
              >
                {t("Обрати готову казку")}
              </Btn>
              {preparedOpen && (
                <div className="space-y-2 rounded-2xl border-2 border-border bg-background p-3">
                  <h3 className="font-display text-lg font-bold">{t("Готові казки")}</h3>
                  {readyStories(lang).map((prepared) => (
                    <Btn
                      key={prepared.id}
                      variant="soft"
                      aria-label={t("Відкрити казку: {n}", { n: prepared.title })}
                      onClick={() => openPrepared(prepared.id)}
                      className="w-full rounded-2xl px-4 py-3 text-left"
                    >
                      <span className="block">{prepared.title}</span>
                      <span className="mt-0.5 block text-xs font-normal leading-snug text-muted-foreground">
                        {prepared.desc}
                      </span>
                    </Btn>
                  ))}
                </div>
              )}
            </div>
          </>
        ) : (
          <article className="animate-fade-up space-y-4" aria-live="polite">
            <StoryPreview who={who} place={place} icon={feelingIcon} showHero />
            {source === "app" && (
              <p className="rounded-2xl bg-secondary p-4 text-sm text-secondary-foreground">
                {t(
                  "Казкар зараз відпочиває, тому цю казку складено тут, у застосунку. Готові казки чекають у Нічному небі.",
                )}
              </p>
            )}
            <div className="paper-card overflow-hidden p-5 text-card-foreground sm:p-6">
              <p className="text-xs font-extrabold uppercase tracking-wide text-muted-foreground">
                {t(
                  source === "ai"
                    ? story.writer === "openai"
                      ? "Нова казка з OpenAI"
                      : "Нова казка з Claude"
                    : source === "ready"
                      ? "Готова казка"
                      : "Складено в застосунку",
                )}
              </p>
              <h2 className="mt-1 font-display text-3xl font-bold">{story.title}</h2>
              <div className="mt-5 space-y-5">
                {story.scenes.map((scene, i) => (
                  <section
                    key={`${i}-${scene.text.slice(0, 20)}`}
                    className="animate-step relative overflow-hidden rounded-2xl border border-border/60 bg-secondary/25 p-4"
                    style={{ animationDelay: `${i * 120}ms` }}
                  >
                    <Glyph
                      emoji={feelingIcon}
                      className="absolute right-3 top-3 h-6 w-6 animate-float"
                      style={{ animationDelay: `${i * 0.35}s` }}
                    />
                    <h3 className="text-sm font-extrabold uppercase tracking-wide text-primary">
                      {t("Сцена {n}", { n: i + 1 })}
                    </h3>
                    <p className="mt-1 text-lg leading-relaxed">{scene.text}</p>
                  </section>
                ))}
              </div>
              {source === "ai" && (
                <div className="mt-4">
                  <ReportAi
                    kind="story"
                    content={[story.title, ...story.scenes.map((x) => x.text)].join("\n")}
                  />
                </div>
              )}
              <div className="mt-6 space-y-2">
                <StoryPreview who={who} place={place} icon={feelingIcon} showHero compact />
                <p className="rounded-2xl bg-secondary p-4 font-bold">{story.closing}</p>
              </div>
              <div className="mt-4 flex flex-wrap gap-2">
                <Btn
                  variant="soft"
                  aria-label={speaking ? t("Зупинити читання") : t("Слухати голосом пристрою")}
                  onClick={() => {
                    if (speaking) {
                      stopSpeaking();
                      return;
                    }
                    setHasRead(true);
                    speak(
                      [story.title, ...story.scenes.map((s) => s.text), story.closing].join(". "),
                      { force: true, localOnly: true, who },
                    );
                  }}
                >
                  <span className="inline-flex items-center gap-2">
                    {speaking ? <Square className="h-5 w-5" /> : <Volume2 className="h-5 w-5" />}
                    {speaking
                      ? t("Зупинити читання")
                      : hasRead
                        ? t("Слухати ще раз")
                        : t("Слухати голосом пристрою")}
                  </span>
                </Btn>
              </div>
              <p className="mt-2 text-sm text-muted-foreground">
                {t(
                  "Читання відбувається на цьому пристрої; текст казки нікуди не надсилається для озвучення.",
                )}
              </p>
            </div>
            <MagicStage
              theme={place}
              night
              count={7}
              label={t("Торкайся чарівних символів після казки")}
            />
            <div className="grid gap-2 sm:grid-cols-2">
              <Btn onClick={() => void generate()} disabled={loading}>
                <span className="inline-flex items-center gap-2">
                  <BookOpen className="h-5 w-5" />
                  {loading ? t("Казка складається…") : t("Інша казка")}
                </span>
              </Btn>
              <Btn variant="soft" onClick={reset}>
                {t("Змінити вибір")}
              </Btn>
            </div>
          </article>
        )}
      </div>
    </Scene>
  );
}
