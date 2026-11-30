import { CHARACTERS, type CharId } from "@/content/characters";
import { PLACES } from "@/content/places";
import { tr } from "@/lib/i18n";
import type { Lang } from "@/lib/store";
import { itemAtOr } from "./list";

export type BuiltFeeling = "calm" | "sad" | "worried" | "angry" | "proud" | "curious";

const FEELING_LINES: Record<BuiltFeeling, string> = {
  calm: "Можна було просто дихати й нічого не вирішувати.",
  sad: "Сум був поруч. {who} не проганяє його — просто сидить разом із ним.",
  worried: "Хвилювання скидалося на маленьку хмарку: вона є, і з нею можна йти далі.",
  angry: "Злість була гарячою, як чай. {who} дає їй трохи місця й обирає, що робити далі.",
  proud: "Було чим пишатися: маленький крок виявився справжнім.",
  curious: "Цікавість тягне вперед, і {who} обережно ступає далі.",
};

const PLACE_LINES: Record<string, string> = {
  garden: "У саду пахло землею й соняшниками, а листя шепотіло.",
  forest: "Ліс шумів тихо, і стежка сама вела вперед.",
  meadow: "На лузі гойдалися квіти, а вітер був м’який, як ковдра.",
  clouds: "Хмари пливли повільно, і можна було спертися на них поглядом.",
  sky: "Над головою горіли зорі, і кожна була чиєюсь маленькою історією.",
  studio: "На столі лежали фарби, і білий аркуш чекав.",
  path: "Стежка була звичайна, але кроки на ній були свої.",
  safe: "У безпечному місці було тепло, і ніхто не квапив.",
};
// Variations so "another story" never repeats the same tale twice in a row.
const OPENINGS = [
  "{who} приходить у {place}. Там тихо, і можна не поспішати.",
  "Одного ранку {who} вирушає у {place}, тримаючи в кишені маленький камінчик на щастя.",
  "Увечері {who} тихенько зазирає у {place} — там світиться теплий вогник.",
];
const ENDINGS = [
  "Спочатку {who} просто стоїть. Потім робить один маленький крок — невеликий, але свій.",
  "{who} всміхається собі й махає місцю на прощання, знаючи, що можна повернутися.",
  "Їжачок Ліхтарик присвічує стежку, і {who} спокійно рушає додому.",
];
const TITLES = [
  "Казка про {place}, де було тепло",
  "Маленька пригода в місці: {place}",
  "Тихий вечір: {place}",
];
const FALLBACK_PLACE = "Було тихо, і можна було не поспішати.";

/** App-written story from the same three approved choices: no network, no child text. */
export function composedStory(input: {
  who: CharId;
  place: string;
  feeling: BuiltFeeling;
  lang: Lang;
  /** Which variation to tell; any integer works. */
  variant?: number;
}) {
  const v = Number.isFinite(input.variant) ? Math.abs(Math.trunc(input.variant ?? 0)) : 0;
  const name = tr(CHARACTERS[input.who].name, input.lang);
  const placeName = tr(
    PLACES.find((p) => p.id === input.place)?.name ?? "Чарівне місце",
    input.lang,
  );
  const scenes = [
    itemAtOr(OPENINGS, v, FALLBACK_PLACE),
    PLACE_LINES[input.place] ?? FALLBACK_PLACE,
    FEELING_LINES[input.feeling],
    itemAtOr(ENDINGS, v, FALLBACK_PLACE),
  ].map((line) =>
    tr(line, input.lang, { who: name, place: placeName })
      .replaceAll("{who}", name)
      .replaceAll("{place}", placeName),
  );
  return {
    title: tr(itemAtOr(TITLES, v, "Казка про {place}, де було тепло"), input.lang, {
      place: placeName,
    }).replaceAll("{place}", placeName),
    scenes: scenes.map((text) => ({ text })),
    closing: tr(
      "Ця казка не мусить закінчуватися правильно. Достатньо, що {who} тут.",
      input.lang,
      { who: name },
    ).replaceAll("{who}", name),
  };
}
