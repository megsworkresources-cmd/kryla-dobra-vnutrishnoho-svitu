import { CHARACTERS, type CharId } from "@/content/characters";
import { PLACES } from "@/content/places";
import { tr } from "@/lib/i18n";
import type { Lang } from "@/lib/store";
import { itemAtOr } from "./list";

export type BuiltFeeling = "calm" | "sad" | "worried" | "angry" | "proud" | "curious";

/**
 * Two lines per feeling, so "another story" changes how the feeling is met, not
 * only how the story opens.
 */
const FEELING_LINES: Record<BuiltFeeling, [string, string]> = {
  calm: [
    "Можна було просто дихати й нічого не вирішувати.",
    "Тиша була не порожня, а наповнена спокоєм.",
  ],
  sad: [
    "Сум був поруч. {who} не проганяє його — просто сидить разом із ним.",
    "Іноді сум — це спосіб сказати, що щось було важливе.",
  ],
  worried: [
    "Хвилювання скидалося на маленьку хмарку: вона є, і з нею можна йти далі.",
    "Хвилювання не зникає одразу, але поруч із ним дихати трохи легше.",
  ],
  angry: [
    "Злість була гарячою, як чай. {who} дає їй трохи місця й обирає, що робити далі.",
    "Злість можна впізнати й не лякатися її.",
  ],
  proud: [
    "Було чим пишатися: маленький крок виявився справжнім.",
    "Маленький крок — теж справжня пригода.",
  ],
  curious: [
    "Цікавість тягне вперед, і {who} обережно ступає далі.",
    "Попереду було стільки всього, що очі розбігалися.",
  ],
};

/** Two lines per place, so the same place does not read identically every time. */
const PLACE_LINES: Record<string, [string, string]> = {
  garden: [
    "У саду пахло землею й соняшниками, а листя шепотіло.",
    "Між соняшниками гуляв теплий вітер, і земля була м’яка.",
  ],
  forest: [
    "Ліс шумів тихо, і стежка сама вела вперед.",
    "Поміж дерев ховалися тіні, але стежка була привітна.",
  ],
  meadow: [
    "На лузі гойдалися квіти, а вітер був м’який, як ковдра.",
    "Коники цвірінькали в траві, і час ішов повільно.",
  ],
  clouds: [
    "Хмари пливли повільно, і можна було спертися на них поглядом.",
    "Хмари були схожі на подушки, і на них хотілося відпочити.",
  ],
  sky: [
    "Над головою горіли зорі, і кожна була чиєюсь маленькою історією.",
    "Небо було глибоке, і зорі світили рівно й спокійно.",
  ],
  studio: [
    "На столі лежали фарби, і білий аркуш чекав.",
    "Пензлі стояли в банці, а фарби пахли свіжістю.",
  ],
  path: [
    "Стежка була звичайна, але кроки на ній були свої.",
    "Стежка вилася між кущами, і кожен крок був тільки твій.",
  ],
  safe: [
    "У безпечному місці було тепло, і ніхто не квапив.",
    "Там можна було згорнутися калачиком і нікуди не квапитися.",
  ],
};
const FALLBACK_PLACE = "Було тихо, і можна було не поспішати.";

// Variations so "another story" never repeats the same tale twice in a row.
const OPENINGS = [
  "{who} приходить у {place}. Там тихо, і можна не поспішати.",
  "Одного ранку {who} вирушає у {place}, тримаючи в кишені маленький камінчик на щастя.",
  "Увечері {who} тихенько зазирає у {place} — там світиться теплий вогник.",
  "{who} ступає у {place}, і вітер приносить запах дощу й трави.",
  "У {place} {who} знаходить тихе місце, де можна просто побути.",
  "{who} приходить у {place} з маленьким ліхтариком у руці.",
];
const ENDINGS = [
  "Спочатку {who} просто стоїть. Потім робить один маленький крок — невеликий, але свій.",
  "{who} всміхається собі й махає місцю на прощання, знаючи, що можна повернутися.",
  "Їжачок Ліхтарик присвічує стежку, і {who} спокійно рушає додому.",
  "Тут {who} помічає: те, що здавалося важким, уже не таке велике.",
  "{who} ще трохи сидить у тиші, а потім підводиться — спокійно й у своєму темпі.",
  "{who} забирає з {place} один теплий спогад.",
];
const TITLES = [
  "Казка про {place}, де було тепло",
  "Маленька пригода в місці: {place}",
  "Тихий вечір: {place}",
  "Маленька стежка: {place}",
  "{place} і тихий вогник",
  "Історія, яку {who} забирає додому",
];
const CLOSINGS = [
  "Ця казка не мусить закінчуватися правильно. Достатньо, що {who} тут.",
  "Казка може закінчитися тут — і цього достатньо.",
];

/** App-written story from the same three approved choices: no network, no child text. */
export function composedStory(input: {
  who: CharId;
  place: string;
  feeling: BuiltFeeling;
  lang: Lang;
  /** Which variation to tell; any integer works. */
  variant?: number;
}) {
  const raw = Number.isFinite(input.variant) ? Math.abs(Math.trunc(input.variant ?? 0)) : 0;
  const name = tr(CHARACTERS[input.who].name, input.lang);
  const placeName = tr(
    PLACES.find((p) => p.id === input.place)?.name ?? "Чарівне місце",
    input.lang,
  );
  const placeLines = PLACE_LINES[input.place] ?? [FALLBACK_PLACE, FALLBACK_PLACE];
  const feelingLines = FEELING_LINES[input.feeling] ?? [FALLBACK_PLACE, FALLBACK_PLACE];
  // Each part cycles on its own length, so consecutive variants differ everywhere
  // and the whole combination only repeats after the longest cycle.
  const scenes = [
    itemAtOr(OPENINGS, raw, FALLBACK_PLACE),
    itemAtOr(placeLines, raw, FALLBACK_PLACE),
    itemAtOr(feelingLines, raw, FALLBACK_PLACE),
    itemAtOr(ENDINGS, raw, FALLBACK_PLACE),
  ].map((line) =>
    tr(line, input.lang, { who: name, place: placeName })
      .replaceAll("{who}", name)
      .replaceAll("{place}", placeName),
  );
  return {
    title: tr(itemAtOr(TITLES, raw, "Казка про {place}, де було тепло"), input.lang, {
      place: placeName,
      who: name,
    })
      .replaceAll("{place}", placeName)
      .replaceAll("{who}", name),
    scenes: scenes.map((text) => ({ text })),
    closing: tr(itemAtOr(CLOSINGS, raw, CLOSINGS[0] ?? ""), input.lang, { who: name }).replaceAll(
      "{who}",
      name,
    ),
  };
}
