import { findActivity } from "./catalog";
import type { CharId } from "./characters";
import type { Lang } from "@/lib/store";

/**
 * The helper's answer when no model is available.
 *
 * The helper used to dead-end with "temporarily unavailable" whenever the
 * gateway key was missing or the model failed — and the only instruction to
 * tell a trusted adult about harm lived in the model prompt, so a child who
 * wrote "мене кривдять" got nothing. This module is app-written, recommends
 * only keys from the catalogue, never echoes the child's words, and has an
 * explicit trusted-adult path. It runs on the server and in the browser, so the
 * same answer works offline and when signed out.
 */

export type LocalMood = "calm" | "cheer" | "listen" | "think";

export interface LocalSuggestion {
  activity: string;
  guide: CharId;
  mood: LocalMood;
  feeling: string;
  reply: string;
  why: string;
  /** Marks the answer as app-written so the UI never presents it as model output. */
  local: true;
}

/** Words that mean a child may be unsafe; these always get the adult path. */
const CRISIS =
  /(?:кривд|б['’ʼ]?ють|б['’ʼ]?є(?![А-Яа-яЇїІіЄєҐґ])|насильств|знуща|образ|принижу|погрож|загрож|не хочу жити|самогуб|заподіяти собі шкод|різати себе|бити себе|боюся йти додому|\b(?:hit|hits|hurt|hurts|abuse[ds]?|bull(?:y|ies|ied)|threaten(?:s|ed)?|kill myself|suicide|self[- ]harm)\b)/i;

type Rule = {
  pattern: RegExp;
  activity: string;
  guide: CharId;
  mood: LocalMood;
  feeling: [string, string];
  reply: [string, string];
  why: [string, string];
};

/** Specific feelings first; the first match wins. */
const RULES: readonly Rule[] = [
  {
    pattern: /боюся (?:спроб|сказати|виступ|підійти)|соромлюся|не наваж|смілив/i,
    activity: "path-step",
    guide: "olenka",
    mood: "calm",
    feeling: ["хвилювання", "nervous"],
    reply: [
      "Сміливість не означає не боятися. Іноді це просто маленький крок, менший, ніж здається.",
      "Courage does not mean not being scared. Sometimes it is just one small step, smaller than it seems.",
    ],
    why: [
      "Крок, який ти обираєш сам, легше зробити, ніж велику спробу.",
      "A step you choose yourself is easier to take than a big attempt.",
    ],
  },
  {
    pattern: /самот|нікому|нема з ким|сама\b|сам\b/i,
    activity: "sky-bridge",
    guide: "solomiya",
    mood: "listen",
    feeling: ["самотність", "loneliness"],
    reply: [
      "Самотність буває навіть тоді, коли хтось поруч. Можна почати з маленького кроку до когось.",
      "Loneliness can be there even when someone is nearby. You can start with one small step towards someone.",
    ],
    why: [
      "Історія про дружбу нагадує, що зв’язок починається з малого.",
      "A story about friendship reminds us that connection starts small.",
    ],
  },
  {
    pattern: /сум|плач|сумую|розлук|сумн/i,
    activity: "sky-rain",
    guide: "solomiya",
    mood: "listen",
    feeling: ["сум", "sadness"],
    reply: [
      "Сум — справжнє почуття, і його не треба ховати. Можна побути з ним трохи, а потім зробити щось тепле для себе.",
      "Sadness is a real feeling, and it does not need hiding. You can sit with it a while, then do something warm for yourself.",
    ],
    why: [
      "У казці сум зустрічають поруч із кимось — і стає трохи легше.",
      "In the story, sadness is met alongside someone — and it gets a little lighter.",
    ],
  },
  {
    pattern: /страш|тривог|хвилю|панік|боюся|переживаю/i,
    activity: "clouds-senses",
    guide: "daryna",
    mood: "calm",
    feeling: ["страх", "fear"],
    reply: [
      "Страх — твій охоронець, але іноді він перебільшує. Спробуй повернутися до того, що поруч: побачити, почути, торкнутися.",
      "Fear is your guard, but sometimes it exaggerates. Try coming back to what is nearby: see it, hear it, touch it.",
    ],
    why: [
      "П’ять опор повертають увагу до кімнати навколо тебе.",
      "Five anchors bring your attention back to the room around you.",
    ],
  },
  {
    pattern: /зл|лють|драту|бішу|несправедлив/i,
    activity: "path-pause",
    guide: "taras",
    mood: "think",
    feeling: ["злість", "anger"],
    reply: [
      "Злість каже, що щось несправедливо. Її можна помітити й дати трохи місця, перш ніж вирішувати, що робити.",
      "Anger says something is unfair. You can notice it and give it some room before deciding what to do.",
    ],
    why: [
      "Пауза між почуттям і дією — це вже вибір.",
      "A pause between the feeling and the action is already a choice.",
    ],
  },
  {
    pattern: /засну|спати|не можу заснути|втом|сон\b/i,
    activity: "sky-sleep",
    guide: "solomiya",
    mood: "calm",
    feeling: ["втома", "tiredness"],
    reply: [
      "Коли думки не дають заснути, допомагає повільна тиха мандрівка — без поспіху й без вимог.",
      "When thoughts keep you awake, a slow quiet journey helps — no rush, nothing demanded.",
    ],
    why: [
      "Повільна історія дає думкам місце, і тіло поступово заспокоюється.",
      "A slow story gives thoughts room, and the body slowly settles.",
    ],
  },
  {
    pattern: /думк|голова|перестати думати|шумить|не можу перестати/i,
    activity: "clouds-thoughts",
    guide: "marko",
    mood: "think",
    feeling: ["багато думок", "busy thoughts"],
    reply: [
      "Коли думок багато, їх не обов’язково зупиняти. Можна подивитися на одну з них збоку.",
      "When thoughts are many, they do not have to stop. You can look at one of them from the side.",
    ],
    why: [
      "Інший погляд на думку робить її трохи менш всемогутньою.",
      "Another view of a thought makes it a little less all-powerful.",
    ],
  },
  {
    pattern: /нудно|нудьг|нічого робити/i,
    activity: "studio-draw",
    guide: "marko",
    mood: "cheer",
    feeling: ["нудьга", "boredom"],
    reply: [
      "Нудьга — це порожнє місце, у яке може прийти щось нове. Можна почати з чистого аркуша.",
      "Boredom is an empty space that something new can fill. You can start with a blank sheet.",
    ],
    why: [
      "Малюнок не мусить бути гарним — достатньо, що він твій.",
      "A drawing does not have to be good — it only has to be yours.",
    ],
  },
  {
    pattern: /раді|щаст|весел|пиша|добре мені/i,
    activity: "studio-color",
    guide: "marko",
    mood: "cheer",
    feeling: ["радість", "joy"],
    reply: [
      "Радість теж варто помічати. Можна дати їй колір і трохи часу.",
      "Joy is worth noticing too. You can give it a colour and a little time.",
    ],
    why: [
      "Коли радість має колір, її легше згадати потім.",
      "When joy has a colour, it is easier to remember later.",
    ],
  },
  {
    pattern: /сором|винн|помилк|не вдалося|зіпсут/i,
    activity: "path-mistake",
    guide: "olenka",
    mood: "listen",
    feeling: ["сором", "shame"],
    reply: [
      "Помилка не робить тебе поганим. Вона лише показує, де можна спробувати ще раз.",
      "A mistake does not make you bad. It only shows where you can try again.",
    ],
    why: [
      "Помилка — це частина історії, а не вся історія.",
      "A mistake is part of the story, not the whole story.",
    ],
  },
];

const DEFAULT: Rule = {
  pattern: /.*/,
  activity: "clouds-haven",
  guide: "lihtaryk",
  mood: "calm",
  feeling: ["спокій", "calm"],
  reply: [
    "Можна побути в тихому місці й нічого не вирішувати. Іноді цього достатньо.",
    "You can stay somewhere quiet and decide nothing at all. Sometimes that is enough.",
  ],
  why: [
    "Тихе місце не вимагає від тебе жодних відповідей.",
    "A quiet place asks nothing of you.",
  ],
};

const CRISIS_RULE: Rule = {
  pattern: CRISIS,
  activity: "clouds-anchor",
  guide: "solomiya",
  mood: "listen",
  feeling: ["важливо", "important"],
  reply: [
    "Це важливо. Про це варто розповісти дорослому, якому ти довіряєш, — сьогодні, якщо можеш. Якщо небезпека поруч просто зараз, поклич дорослого негайно.",
    "This matters. Please tell a grown-up you trust — today, if you can. If you are in danger right now, ask a grown-up for help straight away.",
  ],
  why: [
    "Коли поруч є дорослий, якому ти довіряєш, тобі легше й безпечніше.",
    "With a grown-up you trust nearby, you are safer and less alone.",
  ],
};

/** True when the child's words may describe harm; exported so tests can guard it. */
export function isCrisisText(text: string): boolean {
  return CRISIS.test(text);
}

function build(rule: Rule, lang: Lang): LocalSuggestion {
  // A catalogue key is part of the contract; if one ever disappears, recommend
  // the quiet haven rather than a dead link.
  const activity = findActivity(rule.activity) ? rule.activity : "clouds-haven";
  const pick = (pair: [string, string]) => (lang === "en" ? pair[1] : pair[0]);
  return {
    activity,
    guide: rule.guide,
    mood: rule.mood,
    feeling: pick(rule.feeling),
    reply: pick(rule.reply),
    why: pick(rule.why),
    local: true,
  };
}

/** An app-written suggestion that never echoes the child's words and never fails. */
export function localSuggestion(text: string, lang: Lang = "uk"): LocalSuggestion {
  const rule = isCrisisText(text) ? CRISIS_RULE : (RULES.find((r) => r.pattern.test(text)) ?? DEFAULT);
  return build(rule, lang);
}
