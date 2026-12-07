import { beforeEach, describe, expect, it } from "vitest";
import { initialLang, rememberLang } from "@/lib/lang-preference";

/** jsdom keeps cookies per test file, so every case starts from no choice at all. */
function forgetLanguage() {
  document.cookie = "lang=; path=/; expires=Thu, 01 Jan 1970 00:00:00 GMT";
}

describe("the language cookie", () => {
  beforeEach(forgetLanguage);

  it("carries the chosen language where the server can read it", () => {
    expect(initialLang()).toBeUndefined();

    rememberLang("en");
    expect(document.cookie).toContain("lang=en");
    expect(initialLang()).toBe("en");

    rememberLang("uk");
    expect(document.cookie).toContain("lang=uk");
    expect(initialLang()).toBe("uk");
  });

  it("ignores anything the app never writes", () => {
    document.cookie = "lang=fr; path=/";
    expect(initialLang()).toBeUndefined();

    document.cookie = "other=en; path=/";
    expect(initialLang()).toBeUndefined();

    document.cookie = "lang=english; path=/";
    expect(initialLang()).toBeUndefined();
  });

  it("is not confused by another cookie that ends the same way", () => {
    document.cookie = "notlang=en; path=/";
    expect(initialLang()).toBeUndefined();

    document.cookie = "lang=uk; path=/";
    document.cookie = "notlang=en; path=/";
    expect(initialLang()).toBe("uk");
  });
});
