import { describe, expect, it } from "vitest";
import {
  BEHIND_GRACE_MINUTES,
  PROBE_MAX_AGE_MINUTES,
  evaluateDeployProbeHealth,
} from "../../scripts/deploy-health-probe-core.mjs";

const now = Date.parse("2026-12-03T04:00:00Z");
const minutesAgo = (minutes: number) => new Date(now - minutes * 60_000).toISOString();

const inSync = {
  lastStatus: "in_sync",
  lastProbeAt: minutesAgo(12),
  lastCheckedAt: minutesAgo(12),
  lastDeployedCommit: "2f856ca41d3daed47c38cc8bb9e62063ea47c966",
  lastMainCommit: "2f856ca41d3daed47c38cc8bb9e62063ea47c966",
  probes24h: 24,
  inSync24h: 24,
  now,
};

describe("hourly production probe health", () => {
  it("passes when production is main's head", () => {
    const verdict = evaluateDeployProbeHealth(inSync);
    expect(verdict.ok).toBe(true);
    expect(verdict.line).toContain("2f856ca");
    expect(verdict.line).toContain("24 of 24 probes");
  });

  it("stays green without an alert webhook while production is current", () => {
    const verdict = evaluateDeployProbeHealth({ ...inSync, alertChannel: false });
    expect(verdict.ok).toBe(true);
  });

  it("says a stale deployment cannot be delivered when no webhook is configured", () => {
    const verdict = evaluateDeployProbeHealth({
      ...inSync,
      lastStatus: "behind",
      lastMainCommittedAt: minutesAgo(180),
      alertChannel: false,
    });

    expect(verdict.ok).toBe(false);
    expect(verdict.problems.join(" ")).toContain("deploy_alert_webhook_url");
  });

  it("says the webhook rejected its last message", () => {
    const verdict = evaluateDeployProbeHealth({
      ...inSync,
      lastStatus: "unreachable",
      alertChannel: true,
      lastAlertStatus: "failed",
    });

    expect(verdict.ok).toBe(false);
    expect(verdict.problems.join(" ")).toContain("rejected its last message");
  });

  it("does not complain about delivery when the webhook is set and accepted", () => {
    const verdict = evaluateDeployProbeHealth({
      ...inSync,
      lastStatus: "unreachable",
      alertChannel: true,
      lastAlertStatus: "sent",
    });

    expect(verdict.ok).toBe(false);
    expect(verdict.problems.join(" ")).not.toContain("deploy_alert_webhook_url");
  });

  it("fails when the probe has never run", () => {
    const verdict = evaluateDeployProbeHealth({ lastProbeAt: null, now });
    expect(verdict.ok).toBe(false);
    expect(verdict.problems.join(" ")).toContain("never run");
  });

  it("reports a stopped probe and the missing alert channel together", () => {
    const verdict = evaluateDeployProbeHealth({
      ...inSync,
      lastProbeAt: minutesAgo(PROBE_MAX_AGE_MINUTES + 15),
      alertChannel: false,
    });

    expect(verdict.ok).toBe(false);
    expect(verdict.problems.join(" ")).toContain("deploy-health-probe");
    expect(verdict.problems.join(" ")).toContain("deploy_alert_webhook_url");
  });

  it("fails when the pg_cron job stopped firing", () => {
    const verdict = evaluateDeployProbeHealth({
      ...inSync,
      lastProbeAt: minutesAgo(PROBE_MAX_AGE_MINUTES + 15),
    });
    expect(verdict.ok).toBe(false);
    expect(verdict.problems.join(" ")).toContain("deploy-health-probe is not running");
  });

  it("fails when a probe fired but never settled", () => {
    const verdict = evaluateDeployProbeHealth({
      lastProbeAt: minutesAgo(20),
      lastCheckedAt: null,
      lastStatus: null,
      now,
    });
    expect(verdict.ok).toBe(false);
    expect(verdict.problems.join(" ")).toContain("never settled");
  });

  it("passes a behind deployment whose merge is still building", () => {
    const verdict = evaluateDeployProbeHealth({
      ...inSync,
      lastStatus: "behind",
      lastDeployedCommit: "2f856ca41d3daed47c38cc8bb9e62063ea47c966",
      lastMainCommit: "abcdef0123456789abcdef0123456789abcdef01",
      lastMainCommittedAt: minutesAgo(BEHIND_GRACE_MINUTES - 10),
      lastDetail: "production serves 2f856ca, main is abcdef0",
    });
    expect(verdict.ok).toBe(true);
    expect(verdict.line).toContain("still in flight");
  });

  it("fails a deployment that fell behind an old merge", () => {
    const verdict = evaluateDeployProbeHealth({
      ...inSync,
      lastStatus: "behind",
      lastMainCommit: "abcdef0123456789abcdef0123456789abcdef01",
      lastMainCommittedAt: minutesAgo(5 * 60),
      lastDetail: "production serves 2f856ca, main is abcdef0",
    });
    expect(verdict.ok).toBe(false);
    expect(verdict.problems.join(" ")).toContain("stale");
  });

  it("fails when production did not name a commit", () => {
    const verdict = evaluateDeployProbeHealth({
      ...inSync,
      lastStatus: "unreachable",
      lastDetail: "production /version.json answered 503",
    });
    expect(verdict.ok).toBe(false);
    expect(verdict.problems.join(" ")).toContain("503");
  });

  it("fails closed when GitHub's answer could not be read", () => {
    const verdict = evaluateDeployProbeHealth({
      ...inSync,
      lastStatus: "unknown",
      lastDetail: "GitHub commits/main answered 403 (unauthenticated rate limit)",
    });
    expect(verdict.ok).toBe(false);
    expect(verdict.problems.join(" ")).toContain("403");
  });

  it("fails a current commit whose page no longer renders", () => {
    const verdict = evaluateDeployProbeHealth({
      ...inSync,
      lastStatus: "broken",
      lastDetail: "production /world answered 500",
    });
    expect(verdict.ok).toBe(false);
    expect(verdict.problems.join(" ")).toContain("500");
    expect(verdict.problems.join(" ")).toContain("build is broken");
  });

  it("fails when the production worker stopped precaching the offline files", () => {
    const verdict = evaluateDeployProbeHealth({
      ...inSync,
      lastStatus: "broken",
      lastDetail: 'production /sw.js does not precache "manifest.webmanifest"',
    });
    expect(verdict.ok).toBe(false);
    expect(verdict.problems.join(" ")).toContain("does not precache");
    expect(verdict.problems.join(" ")).toContain("build is broken");
  });

  it("fails a verdict it does not recognise", () => {
    const verdict = evaluateDeployProbeHealth({ ...inSync, lastStatus: "pending" });
    expect(verdict.ok).toBe(false);
    expect(verdict.problems.join(" ")).toContain("pending");
  });
});
