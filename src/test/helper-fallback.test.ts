import { describe, expect, it } from "vitest";
import { findActivity } from "@/content/catalog";
import { isCrisisText, localSuggestion } from "@/content/helper-fallback.i18n";

const SAMPLES = [
  "я сумую",
  "мені страшно",
  "я злюся",
  "мені нудно",
  "я радію",
  "у мене багато думок",
  "я не можу заснути",
  "мене образили",
  "соромлюся",
  "самотньо",
  "не знаю",
  "я боюся спробувати",
];

describe("helper fallback", () => {
  it("always recommends a real catalogue activity in both languages", () => {
    for (const text of SAMPLES) {
      for (const lang of ["uk", "en"] as const) {
        const suggestion = localSuggestion(text, lang);
        expect(findActivity(suggestion.activity), `${text}/${lang}`).toBeTruthy();
        expect(suggestion.reply.length, `${text}/${lang}`).toBeGreaterThan(20);
        expect(suggestion.why.length, `${text}/${lang}`).toBeGreaterThan(10);
      }
    }
  });

  it("sends harm or abuse language to a trusted adult, not to an exercise alone", () => {
    for (const text of ["мене кривдять", "він б'є мене", "не хочу жити", "he hits me"]) {
      expect(isCrisisText(text), text).toBe(true);
      const suggestion = localSuggestion(text, "uk");
      expect(suggestion.activity, text).toBe("clouds-anchor");
      expect(suggestion.reply, text).toContain("доросл");
    }
  });

  it("does not treat ordinary feelings as a crisis", () => {
    for (const text of ["я сумую", "мені нудно", "я радію"]) {
      expect(isCrisisText(text), text).toBe(false);
    }
  });

  it("never echoes the child's words back", () => {
    const text = "мені сумно через школу і вчительку";
    const suggestion = localSuggestion(text, "uk");
    expect(suggestion.reply).not.toContain(text);
    expect(suggestion.why).not.toContain(text);
  });

  it("writes English without Ukrainian letters", () => {
    const suggestion = localSuggestion("я сумую", "en");
    expect([suggestion.reply, suggestion.why, suggestion.feeling].join(" ")).not.toMatch(
      /[А-Яа-яІіЇїЄєҐґ]/,
    );
  });
});
