import { describe, expect, it } from "vitest";
import { composedStory } from "@/content/story-builder";

const base = { who: "solomiya", place: "meadow", feeling: "calm", lang: "uk" } as const;

it("always writes four scenes, a title and a closing", () => {
  const story = composedStory(base);
  expect(story.scenes).toHaveLength(4);
  expect(story.title.length).toBeGreaterThan(0);
  expect(story.closing.length).toBeGreaterThan(0);
  for (const scene of story.scenes) expect(scene.text.trim().length).toBeGreaterThan(12);
});

it("keeps the hero and place the child chose", () => {
  const story = composedStory({ ...base, who: "taras", place: "forest" });
  const all = [story.title, ...story.scenes.map((s) => s.text), story.closing].join(" ");
  expect(all).toContain("Тарас");
  expect(all).toContain("Ліс");
  expect(all).not.toContain("{who}");
  expect(all).not.toContain("{place}");
});

it("answers each feeling and place differently", () => {
  const calm = composedStory({ ...base, feeling: "calm" });
  const angry = composedStory({ ...base, feeling: "angry" });
  expect(calm.scenes[2]?.text).not.toBe(angry.scenes[2]?.text);
  const sea = composedStory({ ...base, place: "clouds" });
  expect(sea.scenes[1]?.text).not.toBe(calm.scenes[1]?.text);
});

it("writes the English story in English", () => {
  const story = composedStory({ ...base, lang: "en" });
  const all = [story.title, ...story.scenes.map((s) => s.text), story.closing].join(" ");
  expect(all).not.toMatch(/[А-Яа-яІіЇїЄє]/);
  expect(all).toContain("Solomiya");
});

it("keeps Ukrainian grammar agreeing with every hero, whatever their gender", () => {
  // Past-tense verbs in Ukrainian carry gender, so "{who} прийшов" is wrong for
  // Соломія, Оленка and Дарина. The app-written story uses present tense instead,
  // and this guards every character against a masculine-only verb creeping back.
  const masculineOnly = [
    "прийшов",
    "стояв",
    "посміхнувся",
    "рушив",
    "зазирнув",
    "вирушив",
    "проганяв",
    "сидів",
    "дав їй",
    "вибрав",
    "ступив",
    "був тут",
  ];
  const heroes = ["solomiya", "taras", "olenka", "marko", "daryna", "lihtaryk"] as const;
  const feelings = ["calm", "sad", "worried", "angry", "proud", "curious"] as const;
  for (const who of heroes) {
    for (const feeling of feelings) {
      for (const variant of [0, 1, 2]) {
        const story = composedStory({ who, place: "sky", feeling, lang: "uk", variant });
        const all = [story.title, ...story.scenes.map((s) => s.text), story.closing]
          .join(" ")
          .toLowerCase();
        for (const word of masculineOnly)
          expect(all, `${who}/${feeling}: ${word}`).not.toContain(word);
      }
    }
  }
});

it("never asks a child to hold their breath", () => {
  const all = [composedStory(base), composedStory({ ...base, feeling: "worried", lang: "en" })]
    .flatMap((s) => [s.title, ...s.scenes.map((x) => x.text), s.closing])
    .join(" ")
    .toLowerCase();
  expect(all).not.toContain("затримуй");
  expect(all).not.toContain("hold your breath");
});
describe("app-written story variations", () => {
  it("tells a different story when the child asks for another one", () => {
    const base = {
      who: "taras" as const,
      place: "forest",
      feeling: "worried" as const,
      lang: "uk" as const,
    };
    const a = composedStory({ ...base, variant: 0 });
    const b = composedStory({ ...base, variant: 1 });
    expect(b.title).not.toBe(a.title);
    expect(b.scenes[0]?.text).not.toBe(a.scenes[0]?.text);
  });
  it("keeps changing the story across six taps instead of cycling three titles", () => {
    const titles = new Set(
      Array.from({ length: 6 }, (_, variant) => composedStory({ ...base, variant }).title),
    );
    const openings = new Set(
      Array.from(
        { length: 6 },
        (_, variant) => composedStory({ ...base, variant }).scenes[0]?.text,
      ),
    );
    expect(titles.size).toBe(6);
    expect(openings.size).toBe(6);
  });
  it("corrupt variant counters still produce a complete readable story", () => {
    for (const variant of [NaN, Infinity, -Infinity, -2.5]) {
      const story = composedStory({ ...base, variant });
      expect(story.scenes).toHaveLength(4);
      expect(story.scenes.every((scene) => scene.text.length > 12)).toBe(true);
    }
  });
});
