/** The parts of a helper answer a grown-up report may carry. */
export type ReportableHelperAnswer = {
  activity: string;
  guide: string;
  reply: string;
  why: string;
  /** True when the app wrote the answer from its own catalogue. */
  local?: boolean;
};

const WORD = /[\p{L}\p{N}]+/gu;
const REDACTED = "[…]";
/** A run this long is specific enough to be the child's own phrasing. */
const MIN_RUN = 2;
/** Short function words alone ("я не") are not identifiable. */
const MIN_LONG_WORD = 4;

type Token = { word: string; start: number; end: number };

function tokenize(text: string): Token[] {
  return Array.from(text.matchAll(WORD), (match) => ({
    word: match[0].toLowerCase(),
    start: match.index ?? 0,
    end: (match.index ?? 0) + match[0].length,
  }));
}

/**
 * Replace word runs the model copied verbatim from the child's request (C3.6.6).
 * The prompt already forbids repeating those words; this is the backstop that
 * keeps them out of a stored report when the model does it anyway. Matching is
 * case- and punctuation-insensitive, so `«мені сумно, бо тато кричить»` is found
 * inside a quoted sentence. Only whole-word runs of at least two words are
 * replaced: a single shared word ("сумно") is vocabulary, not an echo.
 */
export function withoutChildWords(text: string, childText: string, minRun = MIN_RUN): string {
  const child = tokenize(childText).map((token) => token.word);
  if (!child.length || !text) return text;
  const mine = tokenize(text);
  const spans: { start: number; end: number }[] = [];
  for (let index = 0; index < mine.length;) {
    const first = mine[index];
    if (!first) break;
    let longest = 0;
    for (let at = 0; at < child.length; at += 1) {
      let run = 0;
      while (
        index + run < mine.length &&
        at + run < child.length &&
        mine[index + run]?.word === child[at + run]
      ) {
        run += 1;
      }
      if (run > longest) longest = run;
    }
    const last = mine[index + longest - 1];
    const slice = mine.slice(index, index + longest);
    const specific =
      longest >= minRun && !!last && slice.some((token) => token.word.length >= MIN_LONG_WORD);
    if (!specific || !last) {
      index += 1;
      continue;
    }
    spans.push({ start: first.start, end: last.end });
    index += longest;
  }
  let out = text;
  for (const span of spans.reverse()) {
    out = `${out.slice(0, span.start)}${REDACTED}${out.slice(span.end)}`;
  }
  return out;
}

/**
 * Report text for a helper answer (C3.6.6). A reviewer needs the model's own
 * wording, so the reply and its "why" sentence are stored next to the activity
 * and character. The child's request is never part of this value: it is used
 * only to strip words the model echoed back (see `withoutChildWords`), and the
 * model's one-word `feeling` is deliberately left out because it paraphrases
 * what the child typed. App-written answers keep only the catalogue pointers,
 * which is all there is to review.
 */
export function helperReportContent(answer: ReportableHelperAnswer, childText = ""): string {
  const pointer = `activity:${answer.activity} guide:${answer.guide}`;
  if (answer.local) return pointer;
  const reply = withoutChildWords(answer.reply, childText);
  const why = withoutChildWords(answer.why, childText);
  return `${pointer}\nreply: ${reply}\nwhy: ${why}`;
}
