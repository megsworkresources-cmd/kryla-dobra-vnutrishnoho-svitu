import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { CHARACTERS, type CharId } from "@/content/characters";
import { composedStory, type BuiltFeeling } from "@/content/story-builder";
import { pluralUk, tr } from "@/lib/i18n";

/**
 * Ukrainian grammar guards for everything a child can read.
 *
 * Two mistakes reached production before this file existed: a story said
 * «Соломія прийшов», and counted nouns were written without agreement. Both are
 * cheap to catch mechanically, so they are tested here rather than by reading copy.
 */
function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return walk(path);
    return path.endsWith(".ts") || path.endsWith(".tsx") ? [path] : [];
  });
}

const literals = (() => {
  const found: { file: string; text: string }[] = [];
  for (const file of walk("src")) {
    if (file.includes("test/") || file.includes("test\\")) continue;
    const source = ts.createSourceFile(
      file,
      readFileSync(file, "utf8"),
      ts.ScriptTarget.Latest,
      true,
    );
    const visit = (node: ts.Node) => {
      if (ts.isStringLiteral(node)) found.push({ file, text: node.text });
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return found;
})();

/** Past-tense and short-form verbs that only agree with a masculine subject. */
const MASCULINE_ONLY = [
  "прийшов",
  "пішов",
  "сказав",
  "зробив",
  "сів",
  "став",
  "побачив",
  "знайшов",
  "взяв",
  "дав",
  "почав",
  "закінчив",
  "посміхнувся",
  "усміхнувся",
  "прокинувся",
  "заснув",
  "повернувся",
  "вирішив",
  "зрадів",
  "заспокоївся",
  "сидів",
  "стояв",
  "читав",
  "малював",
  "грав",
  "слухав",
  "дивився",
  "думав",
  "мріяв",
  "обійняв",
  "приніс",
  "відчув",
  "згадав",
  "забув",
  "відповів",
  "зупинився",
  "сховався",
  "заплакав",
  "засміявся",
  "злякався",
  "втомився",
  "одягнувся",
  "сам",
  "готовий",
  "радий",
  "впевнений",
  "щасливий",
  "втомлений",
  "здивований",
  "сміливий",
  "веселий",
  "сумний",
  "спокійний",
] as const;

/** The mirror list: forms that only agree with a feminine subject. */
const FEMININE_ONLY = [
  "прийшла",
  "пішла",
  "сказала",
  "зробила",
  "сіла",
  "стала",
  "побачила",
  "знайшла",
  "взяла",
  "дала",
  "почала",
  "закінчила",
  "посміхнулася",
  "усміхнулася",
  "прокинулася",
  "заснула",
  "повернулася",
  "вирішила",
  "зраділа",
  "заспокоїлася",
  "сиділа",
  "стояла",
  "читала",
  "малювала",
  "грала",
  "слухала",
  "дивилася",
  "думала",
  "мріяла",
  "обійняла",
  "принесла",
  "відчула",
  "згадала",
  "забула",
  "відповіла",
  "зупинилася",
  "сховалася",
  "заплакала",
  "засміялася",
  "злякалася",
  "втомилася",
  "одягнулася",
  "сама",
  "готова",
  "рада",
  "впевнена",
  "щаслива",
  "втомлена",
  "здивована",
  "смілива",
  "весела",
  "сумна",
  "спокійна",
] as const;

/** Whole-word match that understands Cyrillic letters (JS \b does not). */
const saysWord = (text: string, word: string) =>
  new RegExp(`(?<![А-Яа-яЇїІіЄєҐґ])${word}(?![А-Яа-яЇїІіЄєҐґ])`).test(
    text.toLocaleLowerCase("uk"),
  );

const masculineIn = (text: string) => MASCULINE_ONLY.filter((word) => saysWord(text, word));
const feminineIn = (text: string) => FEMININE_ONLY.filter((word) => saysWord(text, word));

const FEELINGS: BuiltFeeling[] = ["calm", "sad", "worried", "angry", "proud", "curious"];

/** The story text a child actually reads, for one hero, feeling and variation. */
const storyText = (id: CharId, feeling: BuiltFeeling, variant: number) => {
  const story = composedStory({ who: id, place: "garden", feeling, lang: "uk", variant });
  return [story.title, ...story.scenes.map((scene) => scene.text), story.closing].join(" ");
};

/** Every story a hero of one gender can be told, checked against the opposite list. */
const offendersFor = (gender: "f" | "m", find: (text: string) => readonly string[]) =>
  (Object.keys(CHARACTERS) as CharId[])
    .filter((id) => CHARACTERS[id].gender === gender)
    .flatMap((id) =>
      FEELINGS.flatMap((feeling) =>
        [0, 1, 2].flatMap((variant) => {
          const text = storyText(id, feeling, variant);
          return find(text).map((word) => `${id}/${feeling}/${variant}: «${word}» in “${text}”`);
        }),
      ),
    );

describe("Ukrainian count agreement", () => {
  const flower = (n: number) => pluralUk(n, "квітка", "квітки", "квіток");

  it("uses the one form for 1, 21, 101 and 1001", () => {
    expect([1, 21, 101, 1001].map(flower)).toEqual([
      "квітка",
      "квітка",
      "квітка",
      "квітка",
    ]);
  });

  it("uses the few form for 2–4 and their compounds", () => {
    expect([2, 3, 4, 22, 23, 24, 102].map(flower)).toEqual(Array(7).fill("квітки"));
  });

  it("uses the many form for 0, 5+, 11–14 and 100+", () => {
    // Counts are whole flowers. A decimal would take the genitive singular
    // («1,5 квітки»), which pluralUk does not model and no screen asks for.
    expect([0, 5, 10, 11, 12, 13, 14, 20, 25, 100, 111].map(flower)).toEqual(
      Array(11).fill("квіток"),
    );
  });
});

describe("Ukrainian gender agreement", () => {
  it("records a grammatical gender for every character", () => {
    const expected: Record<string, "f" | "m"> = {
      solomiya: "f",
      taras: "m",
      olenka: "f",
      marko: "m",
      daryna: "f",
      lihtaryk: "m",
    };
    expect(Object.keys(CHARACTERS).sort()).toEqual(Object.keys(expected).sort());
    for (const [id, gender] of Object.entries(expected)) {
      expect(CHARACTERS[id as CharId].gender, id).toBe(gender);
    }
  });

  it("never uses a masculine-only form in a {who} template", () => {
    const offenders = literals
      .filter(({ text }) => text.includes("{who}"))
      .flatMap(({ file, text }) =>
        masculineIn(text).map((word) => `${file}: «${word}» in “${text}”`),
      );
    expect(offenders).toEqual([]);
  });

  it("never uses a feminine-only form in a {who} template", () => {
    const offenders = literals
      .filter(({ text }) => text.includes("{who}"))
      .flatMap(({ file, text }) =>
        feminineIn(text).map((word) => `${file}: «${word}» in “${text}”`),
      );
    expect(offenders).toEqual([]);
  });

  it("keeps every app-written story free of masculine-only forms for girls", () => {
    expect(offendersFor("f", masculineIn)).toEqual([]);
  });

  it("keeps every app-written story free of feminine-only forms for boys", () => {
    expect(offendersFor("m", feminineIn)).toEqual([]);
  });
});

describe("counted strings and translations", () => {
  /** The three forms selected by pluralUk for the shared garden. */
  const AGREED = new Set([
    "У саду {n} квітка",
    "У саду {n} квітки",
    "У саду {n} квіток",
  ]);
  /** Words after {n} that never agree with the number. */
  const INVARIANT = new Set(["з", "із", "дн", "пропонує"]);

  const nounAfterNumber = (text: string) =>
    /\{n\}\s+([А-Яа-яЇїІіЄєҐґ’'-]+)/.exec(text)?.[1];

  it("routes a noun after {n} through pluralUk", () => {
    const offenders = literals
      .filter(({ text }) => {
        if (AGREED.has(text)) return false;
        const word = nounAfterNumber(text);
        return word !== undefined && !INVARIANT.has(word);
      })
      .map(({ file, text }) => `${file}: “${text}”`);
    expect(offenders).toEqual([]);
  });

  it("keeps the same placeholders in the English text", () => {
    const offenders: string[] = [];
    for (const { file, text } of literals) {
      const ukrainian = [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();
      if (ukrainian.length === 0) continue;
      const english = [...tr(text, "en").matchAll(/\{(\w+)\}/g)]
        .map((match) => match[1])
        .sort();
      if (english.join(",") !== ukrainian.join(",")) {
        offenders.push(`${file}: “${text}” → “${tr(text, "en")}”`);
      }
    }
    expect(offenders).toEqual([]);
  });
});
