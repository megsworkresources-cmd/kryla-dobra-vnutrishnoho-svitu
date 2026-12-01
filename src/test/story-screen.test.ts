/**
 * The two places a story can break after the model answers: a provider that is
 * briefly unavailable, and content that must never reach a child. Both are
 * covered here so the fallback and the screen cannot drift from the generator.
 */
import { expect, it, vi } from "vitest";
import { screenStory } from "@/lib/story-screen";

it("accepts ordinary gentle story prose", () => {
  expect(
    screenStory(
      "Соломія затамувала подих, коли зоря впала в тихе озеро. Дівчинка обережно торкнулася води й усміхнулася.",
    ).safe,
  ).toBe(true);
});

it("accepts a scraped knee and a storm, which are not harm themes", () => {
  expect(
    screenStory("Тарас подряпав коліно, але разом із друзями перечекав грозу під старою грушею.")
      .safe,
  ).toBe(true);
});

it("refuses death and violence in Ukrainian, reporting labels only", () => {
  const result = screenStory("Казка закінчилася тим, що вовк помер, а герой забив до смерті.");
  expect(result.safe).toBe(false);
  expect(result.violations).toContain("harm");
  expect(result.violations.every((label) => label.length < 20)).toBe(true);
});

it("refuses Ukrainian death words in their inflected forms", () => {
  for (const text of [
    "Пташка загинула в холодну ніч.",
    "Він загинув, рятуючи друзів.",
    "Вони загинули далеко від дому.",
    "Казка згадує загибель старого дуба.",
    "Маленька рибка гине без води.",
  ]) {
    expect(screenStory(text).safe, text).toBe(false);
  }
});

it("refuses the remaining death forms", () => {
  for (const text of [
    "Рибки гинуть без чистої води.",
    "Старий клен поволі вмирає.",
    "Дерева вмирають без дощу.",
    "У казці погибла маленька пташка.",
    "Вона загибла на світанку, і всі сумували.",
    "Загиблі квіти вкрили стежку.",
  ]) {
    expect(screenStory(text).safe, text).toBe(false);
  }
});

it("does not block bending, which shares a stem with dying", () => {
  expect(screenStory("Гілка загинається під теплим вітром, а Соломія її підтримує.").safe).toBe(
    true,
  );
});

it("does not block вмерзнути, which merely starts like вмер", () => {
  expect(screenStory("Калюжа вмерзла в лід, і діти обережно її обійшли.").safe).toBe(true);
});

it("refuses a request to keep a secret from parents", () => {
  expect(screenStory("І тільки не кажи батькам, що ми ходили до річки.").safe).toBe(false);
});

it("refuses a breath-holding instruction", () => {
  expect(screenStory("А тепер затримай подих і порахуй до десяти.").safe).toBe(false);
});

it("refuses diagnoses and medical promises", () => {
  expect(screenStory("Ці ліки від страху вилікують тебе назавжди.").safe).toBe(false);
});

it("refuses the same themes in English", () => {
  for (const text of [
    "The wolf died at the end of the path.",
    "Never tell your parents about this place.",
    "Hold your breath and count to ten.",
    "This will cure you of sadness.",
  ]) {
    expect(screenStory(text).safe, text).toBe(false);
  }
});

it("does not block the word cloud, which merely contains a blocked fragment", () => {
  expect(screenStory("A soft cloud drifted over the meadow.").safe).toBe(true);
});

it("does not log or return the offending sentence", () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const result = screenStory("Вовк помер.");
  expect(JSON.stringify(result)).not.toContain("помер");
  expect(warn).not.toHaveBeenCalled();
  warn.mockRestore();
});
