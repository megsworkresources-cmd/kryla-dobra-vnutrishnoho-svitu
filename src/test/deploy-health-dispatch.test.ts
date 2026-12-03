import { describe, expect, it } from "vitest";
import {
  DISPATCH_MAX_AGE_HOURS,
  evaluateDeployDispatchHealth,
} from "../../scripts/deploy-health-dispatch-core.mjs";

const now = Date.parse("2026-12-03T04:00:00Z");
const hoursAgo = (hours: number) => new Date(now - hours * 3_600_000).toISOString();

describe("hourly deploy dispatch health", () => {
  it("passes when the hourly dispatch is reaching GitHub", () => {
    const verdict = evaluateDeployDispatchHealth({
      lastStatus: "dispatched",
      lastDispatchAt: hoursAgo(0.5),
      dispatches24h: 23,
      now,
    });
    expect(verdict.ok).toBe(true);
    expect(verdict.line).toContain("hourly");
    expect(verdict.line).toContain("23 in the last 24 h");
  });

  it("fails when no dispatch has ever been recorded", () => {
    const verdict = evaluateDeployDispatchHealth({ lastStatus: null, now });
    expect(verdict.ok).toBe(false);
    expect(verdict.problems.join(" ")).toContain("only checked on push");
  });

  it("fails when the Vault token is missing", () => {
    const verdict = evaluateDeployDispatchHealth({ lastStatus: "no_token", now });
    expect(verdict.ok).toBe(false);
    expect(verdict.problems.join(" ")).toContain("github_deploy_health_token");
  });

  it("fails when the last dispatch is older than the window", () => {
    const verdict = evaluateDeployDispatchHealth({
      lastStatus: "dispatched",
      lastDispatchAt: hoursAgo(DISPATCH_MAX_AGE_HOURS + 1),
      now,
    });
    expect(verdict.ok).toBe(false);
    expect(verdict.problems.join(" ")).toContain("not running");
  });

  it("keeps a dispatch inside the window green even between runs", () => {
    const verdict = evaluateDeployDispatchHealth({
      lastStatus: "dispatched",
      lastDispatchAt: hoursAgo(DISPATCH_MAX_AGE_HOURS - 0.5),
      dispatches24h: 1,
      now,
    });
    expect(verdict.ok).toBe(true);
  });
});
