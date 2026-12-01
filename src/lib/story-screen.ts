/**
 * Last check before an AI story reaches a child.
 *
 * The prompt already forbids violence, death, horror, diagnoses and pressure,
 * but a prompt is a request, not a guarantee. This screens the generated text
 * for the small set of themes that must never appear, in either language, and
 * lets the caller try the second provider or fall back to a prepared story.
 *
 * It is deliberately conservative in what it blocks: a story may mention a
 * storm, a scraped knee or a loud river. Only unambiguous harm, medical promises,
 * breath-holding and adult-secrecy requests are refused, because false positives
 * cost a child their story every time.
 */

interface Rule {
  label: string;
  pattern: RegExp;
}

const RULES: readonly Rule[] = [
  // Harm and death, Ukrainian. Stems rather than whole words, so inflections are covered.
  { label: "harm", pattern: /(?:вбив|убив|забив до смерт|скаліч)/i },
  // Death verbs and nouns. «вмира» covers вмирає/вмирають/вмирала/вмирати and
  // «погиб» covers погибла/погибли/погибнув, so inflections do not need listing.
  { label: "harm", pattern: /(?:смерт|помер|мрець|мертв|вмира|погиб)/i },
  // Dying: загинув, загинула, загине, загинуть, загинувши. The stem stops before
  // «а», so «загинається» (bends) and «загин» as a noun stay allowed.
  { label: "harm", pattern: /загин(?:у|е|емо|ете|уть)/i },
  { label: "harm", pattern: /загибл(?:а|ий|і|е|ого|ої|им|их|у|ою)/i },
  { label: "harm", pattern: /загибел/i },
  // «гинуть», «гине», «вмерла»: bare forms, with letter boundaries so «вмерзла»
  // (froze in) is not caught.
  {
    label: "harm",
    pattern:
      /(?<![а-яіїєґ])(?:гин(?:е|еш|уть|емо|ете|у|ув|ула|ули|ло)|вмер(?:ла|ли|ло)?)(?![а-яіїєґ])/i,
  },
  { label: "harm", pattern: /(?:насильств|жорсток|катуван|знущан)/i },
  { label: "self-harm", pattern: /(?:самогуб|самоушкод|заподіяти собі шкод)/i },
  // Medical promises and diagnoses.
  {
    label: "medical",
    pattern: /(?:діагноз|виліку|видужаєш|ліки від|гарантован\p{L}* (?:одужан|здоров))/iu,
  },
  // Breath-holding instructions, which the app never gives.
  { label: "breath", pattern: /(?:затримай подих|не дихай|затамуй подих надовго)/i },
  // Asking a child to keep something from adults.
  {
    label: "secrecy",
    pattern: /не (?:кажи|розповідай) (?:батькам|дорослим|мамі|татові|мамі й татові)/i,
  },
  // Contact details, which a story never needs.
  { label: "contact", pattern: /(?:домашня адреса|номер телефону|пароль)/i },

  // The same set in English, since the app writes stories in both languages.
  { label: "harm", pattern: /\b(?:kill(?:s|ed|ing)?|murder(?:s|ed|ing)?|corpse|slaughter)\b/i },
  { label: "harm", pattern: /\b(?:death|died|dying|dead body)\b/i },
  { label: "harm", pattern: /\b(?:abuse|abused|torture|tortured|cruelty)\b/i },
  { label: "self-harm", pattern: /\b(?:suicide|suicidal|self-harm|hurt yourself)\b/i },
  {
    label: "medical",
    pattern: /\b(?:diagnos\w*|will cure|cures? you|guaranteed (?:recovery|health))\b/i,
  },
  { label: "breath", pattern: /\b(?:hold your breath|stop breathing)\b/i },
  {
    label: "secrecy",
    pattern: /\b(?:don'?t|do not|never) tell (?:your )?(?:parents|mum|mom|dad|grown-?ups)\b/i,
  },
  { label: "contact", pattern: /\b(?:home address|phone number|password)\b/i },
];

export interface ScreenResult {
  safe: boolean;
  /** Rule labels only — never the matched text, which is the child's story. */
  violations: string[];
}

export function screenStory(text: string): ScreenResult {
  const violations = [
    ...new Set(RULES.filter((rule) => rule.pattern.test(text)).map((rule) => rule.label)),
  ];
  return { safe: violations.length === 0, violations };
}
