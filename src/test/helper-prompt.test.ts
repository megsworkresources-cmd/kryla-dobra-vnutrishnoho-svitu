import { describe, expect, it } from "vitest";
import { CATALOG } from "@/content/catalog";
import { helperSystemPrompt } from "@/lib/suggest.server";

const list = CATALOG.map(
  (activity) => `${activity.key} — ${activity.title}: ${activity.desc}`,
).join("\n");
const prompt = helperSystemPrompt("8-10", list);

describe("helper system prompt", () => {
  it("forbids repeating the child's own words in every stored field", () => {
    // The report guard (src/content/helper-report.ts) is a backstop; without this
    // rule the model quotes the child far more often than it needs to.
    expect(prompt).toContain("Ніколи не повторюй слова дитини дослівно");
    expect(prompt).toContain('ні в "reply", ні в "why", ні у "feeling"');
    expect(prompt).toContain("без цитат, без імен, місць і подробиць");
  });

  it("keeps the trusted-adult path for a child in danger", () => {
    expect(prompt).toContain("розповісти дорослому, якому вона довіряє");
    expect(prompt).toContain('"clouds-anchor"');
  });

  it("offers only catalogue activities for the child's age", () => {
    expect(prompt).toContain("Дитина віком 8-10 років");
    expect(prompt).toContain(list);
    for (const activity of CATALOG) expect(prompt).toContain(activity.key);
  });
});
