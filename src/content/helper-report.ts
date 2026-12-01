/** The parts of a helper answer a grown-up report may carry. */
export type ReportableHelperAnswer = {
  activity: string;
  guide: string;
  reply: string;
  why: string;
  /** True when the app wrote the answer from its own catalogue. */
  local?: boolean;
};

/**
 * Report text for a helper answer (C3.6.6). A reviewer needs the model's own
 * wording, so the reply and its "why" sentence are stored next to the activity
 * and character. The child's request is never part of this value, and the model's
 * one-word `feeling` is deliberately left out because it can paraphrase what the
 * child typed. App-written answers keep only the catalogue pointers, which is all
 * there is to review.
 */
export function helperReportContent(answer: ReportableHelperAnswer): string {
  const pointer = `activity:${answer.activity} guide:${answer.guide}`;
  if (answer.local) return pointer;
  return `${pointer}\nreply: ${answer.reply}\nwhy: ${answer.why}`;
}
