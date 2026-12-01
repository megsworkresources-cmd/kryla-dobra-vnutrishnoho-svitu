import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { evaluateReportQueue } from "../../scripts/report-queue-core.mjs";

const root = process.cwd();
const migration = readFileSync(
  path.join(root, "supabase/migrations/20261201150000_report_queue_health.sql"),
  "utf8",
);
const workflow = readFileSync(path.join(root, ".github/workflows/report-watch.yml"), "utf8");
const script = readFileSync(path.join(root, "scripts/report-watch.mjs"), "utf8");

describe("report queue", () => {
  it("says so when nothing is waiting", () => {
    const verdict = evaluateReportQueue({ unreviewed: 0, oldestUnreviewedDays: 0 });
    expect(verdict.unreadable).toBe(false);
    expect(verdict.unreviewed).toBe(0);
    expect(verdict.message).toBe("No report is waiting for review.");
  });

  it("counts waiting reports and how long the oldest has waited", () => {
    const verdict = evaluateReportQueue({ unreviewed: 3, oldestUnreviewedDays: 2 });
    expect(verdict.unreadable).toBe(false);
    expect(verdict.unreviewed).toBe(3);
    expect(verdict.oldestDays).toBe(2);
    expect(verdict.message).toBe("3 report(s) waiting for review, oldest 2 day(s) old.");
  });

  it("treats an unreadable answer as unknown, not as an empty queue", () => {
    for (const inputs of [{}, { unreviewed: Number.NaN }, { unreviewed: -1 }]) {
      const verdict = evaluateReportQueue(inputs);
      expect(verdict.unreadable).toBe(true);
      expect(verdict.message).toContain("could not be read");
    }
  });
});

describe("report queue wiring", () => {
  it("exposes only a count and an age, readable with the publishable key", () => {
    expect(migration).toContain("create or replace view public.report_queue_health");
    expect(migration).toMatch(
      /count\(\*\) FILTER \(WHERE reviewed_at IS NULL\)::integer as unreviewed/,
    );
    expect(migration).toMatch(/min\(created_at\)/);
    expect(migration).toContain("grant select on public.report_queue_health to anon");
    expect(script).toContain("report_queue_health");
    expect(script).not.toContain("SUPABASE_DB_PASSWORD");
    expect(workflow).not.toContain("SUPABASE_DB_PASSWORD");
  });

  it("runs hourly and keeps one issue open while a report is unreviewed", () => {
    expect(workflow).toMatch(/cron:\s*"23 \* \* \* \*"/);
    expect(workflow).toContain("node scripts/report-watch.mjs");
    expect(workflow).toContain("gh issue create");
    expect(workflow).toContain("issues: write");
    // An issue left open after the queue empties would swallow the next report, because
    // the workflow only files when no open issue exists.
    expect(workflow).toContain("gh issue close");
    expect(workflow).toMatch(/\[ "\$waiting" = "0" \]/);
    // While it stays open, the count in the issue must follow the queue.
    expect(workflow).toContain("gh issue edit");
    expect(workflow).toContain('grep -qF -- "- Waiting: \\`$waiting\\`"');
    // The notice is the issue, so a waiting report must not turn the hourly run red and
    // train people to ignore it: only an unreadable queue exits non-zero.
    expect(script).toContain("process.exit(0)");
    expect(script).toContain('unreviewed: verdict.unreadable ? "unknown"');
  });
});
