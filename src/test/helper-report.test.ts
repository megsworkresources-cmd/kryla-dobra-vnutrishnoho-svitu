import { describe, expect, it } from "vitest";
import { helperReportContent } from "@/content/helper-report";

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
});
