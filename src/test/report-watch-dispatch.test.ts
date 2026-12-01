import { describe, expect, it } from "vitest";
import {
  DISPATCH_MAX_AGE_HOURS,
  evaluateDispatchHealth,
} from "../../scripts/report-watch-dispatch-core.mjs";

const now = Date.parse("2026-12-01T20:00:00Z");
const hoursAgo = (hours: number) => new Date(now - hours * 3_600_000).toISOString();

describe("hourly report dispatch health", () => {
  it("is quiet when nothing is waiting", () => {
    const verdict = evaluateDispatchHealth({ waiting: 0, now });
    expect(verdict.ok).toBe(true);
    expect(verdict.problems).toEqual([]);
  });

  it("passes when a waiting report is being dispatched", () => {
    const verdict = evaluateDispatchHealth({
      waiting: 1,
      lastStatus: "dispatched",
      lastDispatchAt: hoursAgo(0.5),
      now,
    });
    expect(verdict.ok).toBe(true);
    expect(verdict.line).toContain("1 report(s) waiting");
  });

  it("fails when a report waits and the Vault secret is missing", () => {
    const verdict = evaluateDispatchHealth({ waiting: 2, lastStatus: "no_token", now });
    expect(verdict.ok).toBe(false);
    expect(verdict.problems.join(" ")).toContain("github_report_watch_token");
  });

  it("fails when a report waits and no dispatch has ever been made", () => {
    const verdict = evaluateDispatchHealth({ waiting: 1, lastStatus: null, now });
    expect(verdict.ok).toBe(false);
    expect(verdict.problems.join(" ")).toContain("has ever reached GitHub");
  });

  it("fails when the last dispatch is older than the window", () => {
    const verdict = evaluateDispatchHealth({
      waiting: 1,
      lastStatus: "dispatched",
      lastDispatchAt: hoursAgo(DISPATCH_MAX_AGE_HOURS + 1),
      now,
    });
    expect(verdict.ok).toBe(false);
    expect(verdict.problems.join(" ")).toContain("not running");
  });

  it("treats an unreadable view as a failure, not a quiet pass", () => {
    const verdict = evaluateDispatchHealth({ waiting: Number.NaN, now });
    expect(verdict.ok).toBe(false);
    expect(verdict.problems).toHaveLength(1);
  });
});
