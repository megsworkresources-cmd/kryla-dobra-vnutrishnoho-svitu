import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  MAX_RETENTION_DAYS,
  RETENTION_DAYS,
  retainDays,
  retentionSummary,
} from "../../scripts/report-retention-core.mjs";

const root = process.cwd();

describe("report retention window", () => {
  it("promises the 90 days that /privacy states", () => {
    expect(RETENTION_DAYS).toBe(90);
    expect(retainDays(undefined)).toBe(90);
  });

  it("accepts a shorter window but not a missing, zero or absurd one", () => {
    expect(retainDays("30")).toBe(30);
    expect(retainDays(90)).toBe(90);
    expect(retainDays("0")).toBe(RETENTION_DAYS);
    expect(retainDays("-5")).toBe(RETENTION_DAYS);
    expect(retainDays(String(MAX_RETENTION_DAYS + 1))).toBe(RETENTION_DAYS);
    expect(retainDays("soon")).toBe(RETENTION_DAYS);
  });
});

describe("report retention summary", () => {
  it("reports what the purge deleted and what is still waiting", () => {
    const summary = retentionSummary({ deleted: 3, unreviewed: 1, oldestUnreviewedDays: 4 });
    expect(summary.ok).toBe(true);
    expect(summary.problems).toEqual([]);
    expect(summary.lines[0]).toBe("Deleted 3 reviewed report(s) older than 90 days.");
    expect(summary.lines[1]).toContain("1 report(s) waiting for review");
  });

  it("says so when nothing is waiting", () => {
    const summary = retentionSummary({ deleted: 0, unreviewed: 0, oldestUnreviewedDays: 0 });
    expect(summary.ok).toBe(true);
    expect(summary.lines[1]).toBe("No report is waiting for review.");
  });

  it("fails when a report has waited for review longer than the window", () => {
    const summary = retentionSummary({
      deleted: 1,
      unreviewed: 2,
      oldestUnreviewedDays: 120,
    });
    expect(summary.ok).toBe(false);
    expect(summary.problems[0]).toContain("unreviewed rows are never purged");
  });

  it("treats unreadable counts as a problem instead of a pass", () => {
    expect(
      retentionSummary({ deleted: Number.NaN, unreviewed: 0, oldestUnreviewedDays: 0 }).ok,
    ).toBe(false);
  });
});

describe("report retention wiring", () => {
  const workflow = readFileSync(path.join(root, ".github/workflows/report-retention.yml"), "utf8");
  const script = readFileSync(path.join(root, "scripts/purge-reports.mjs"), "utf8");
  const migration = readdirSync(path.join(root, "supabase/migrations"))
    .filter((name) => name.endsWith(".sql"))
    .sort()
    .map((name) => readFileSync(path.join(root, "supabase/migrations", name), "utf8"))
    .join("\n");

  it("runs daily and warns instead of failing when no password is configured", () => {
    expect(workflow).toMatch(/schedule:/);
    expect(workflow).toMatch(/cron:\s*"\d+ \d+ \* \* \*"/);
    expect(workflow).toContain("node scripts/purge-reports.mjs");
    expect(workflow).not.toContain("--require");
    expect(workflow).toContain("SUPABASE_DB_PASSWORD");
    // The purge runs in the database on pg_cron, so a missing secret leaves only the
    // backlog count unrun: it is announced, not turned into a red run every morning.
    expect(script).toContain("::warning title=Report retention backlog not checked::");
    expect(script).toContain('process.env.GITHUB_ACTIONS === "true"');
  });

  it("deletes through the reviewed_at column only, in a function the app cannot call", () => {
    expect(migration).toContain("add column if not exists reviewed_at timestamptz");
    expect(migration).toContain("create or replace function public.purge_reviewed_ai_reports");
    expect(migration).toContain("where reviewed_at is not null");
    expect(migration).toMatch(
      /revoke all on function public\.purge_reviewed_ai_reports\(integer\) from authenticated/,
    );
    expect(script).toContain("purge_reviewed_ai_reports");
    expect(script).toContain("where reviewed_at is null");
  });

  it("schedules the purge inside the database, so no secret can stop it", () => {
    expect(migration).toContain("create extension if not exists pg_cron");
    expect(migration).toMatch(
      /cron\.schedule\(\s*'purge-reviewed-ai-reports',\s*'13 4 \* \* \*',\s*'select public\.purge_reviewed_ai_reports\(90\)'/,
    );
  });
});
