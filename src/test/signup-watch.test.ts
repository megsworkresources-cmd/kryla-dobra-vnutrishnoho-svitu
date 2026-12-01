import { describe, expect, it } from "vitest";
import {
  DEFAULT_DAILY_MAX,
  DEFAULT_HOURLY_MAX,
  signupVerdict,
  threshold,
} from "../../scripts/signup-watch-core.mjs";

describe("sign-up watch thresholds", () => {
  it("passes an ordinary pilot day", () => {
    expect(signupVerdict({ lastHour: 2, lastDay: 9 })).toEqual({ ok: true, problems: [] });
  });

  it("flags a burst inside one hour even when the day looks fine", () => {
    const verdict = signupVerdict({ lastHour: DEFAULT_HOURLY_MAX + 1, lastDay: 30 });
    expect(verdict.ok).toBe(false);
    expect(verdict.problems[0]).toContain("in the last hour");
  });

  it("flags a slow drip that adds up over a day", () => {
    const verdict = signupVerdict({ lastHour: 3, lastDay: DEFAULT_DAILY_MAX + 5 });
    expect(verdict.ok).toBe(false);
    expect(verdict.problems[0]).toContain("24 hours");
  });

  it("accepts either count on its own when the other is normal", () => {
    expect(signupVerdict({ lastHour: DEFAULT_HOURLY_MAX, lastDay: DEFAULT_DAILY_MAX }).ok).toBe(
      true,
    );
  });

  it("honours a raised threshold for a launch or a partner cohort", () => {
    expect(signupVerdict({ lastHour: 40, lastDay: 40, hourlyMax: 50 }).ok).toBe(true);
  });

  it("treats unreadable counts as a problem instead of a pass", () => {
    expect(signupVerdict({ lastHour: Number.NaN, lastDay: 0 }).ok).toBe(false);
    expect(signupVerdict({ lastHour: 0, lastDay: Number.POSITIVE_INFINITY }).ok).toBe(false);
  });

  it("falls back to the default for a missing, empty or invalid setting", () => {
    expect(threshold(undefined, 7)).toBe(7);
    expect(threshold("", 7)).toBe(7);
    expect(threshold("0", 7)).toBe(7);
    expect(threshold("-3", 7)).toBe(7);
    expect(threshold("12", 7)).toBe(12);
  });
});
