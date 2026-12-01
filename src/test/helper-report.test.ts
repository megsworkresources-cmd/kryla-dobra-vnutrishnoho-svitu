import { describe, expect, it } from "vitest";
import { helperReportContent, withoutChildWords } from "@/content/helper-report";

const childText = "мені сумно, бо тато кричить";

const modelAnswer = {
  activity: "clouds-anchor",
  guide: "solomiya",
  reply: "Спробуй подихати разом із хмаринкою.",
  why: "Повільне дихання допомагає заспокоїтися.",
};

describe("helper report content", () => {
  it("carries the model's own wording next to the activity and character", () => {
    expect(helperReportContent(modelAnswer)).toBe(
      [
        "activity:clouds-anchor guide:solomiya",
        "reply: Спробуй подихати разом із хмаринкою.",
        "why: Повільне дихання допомагає заспокоїтися.",
      ].join("\n"),
    );
  });

  it("keeps only the activity and character for an app-written answer", () => {
    expect(helperReportContent({ ...modelAnswer, local: true })).toBe(
      "activity:clouds-anchor guide:solomiya",
    );
  });

  it("never stores a field the builder was not asked to store", () => {
    // `feeling` is the model's paraphrase of the child's words, so it must not
    // reach a report even when the answer object happens to carry it.
    const withParaphrase = { ...modelAnswer, feeling: "сум через сварку з татом" };
    const content = helperReportContent(withParaphrase);
    expect(content).not.toContain("сварку");
    expect(content).not.toContain("feeling");
  });

  it("removes words the model echoed back from the child's request", () => {
    const content = helperReportContent(
      {
        ...modelAnswer,
        reply: "Ти написала: «мені сумно, бо тато кричить». Спробуй подихати зі мною.",
        why: "Бо тато кричить — це справді важко.",
      },
      childText,
    );
    expect(content).not.toContain("тато");
    expect(content).not.toContain("кричить");
    expect(content).toContain("[…]");
    // The model's own wording around the echo is still there to review.
    expect(content).toContain("Спробуй подихати зі мною.");
    expect(content).toContain("це справді важко.");
  });

  it("keeps the model's wording when it does not repeat the request", () => {
    expect(helperReportContent(modelAnswer, childText)).toBe(helperReportContent(modelAnswer));
  });

  it("treats a single shared feeling word as vocabulary, not an echo", () => {
    expect(withoutChildWords("Коли сумно, дихання допомагає.", childText)).toBe(
      "Коли сумно, дихання допомагає.",
    );
  });
});
