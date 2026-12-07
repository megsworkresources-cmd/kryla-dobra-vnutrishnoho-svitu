import { describe, expect, it } from "vitest";
import {
  JOB_SILENCE_MINUTES,
  REPEAT_WINDOW_MINUTES,
  VERDICT_GRACE_MINUTES,
  evaluateAlertPipelineHealth,
} from "../../scripts/deploy-alert-health-core.mjs";

const now = Date.parse("2026-12-04T12:00:00Z");
const minutesAgo = (minutes: number) => new Date(now - minutes * 60_000).toISOString();

/** One row of `public.deploy_alert_pipeline_health`, healthy. */
const healthy = {
  deploy_alert_job_exists: true,
  deploy_alert_job_active: true,
  deploy_alert_last_started_at: minutesAgo(3),
  deploy_alert_last_status: "succeeded",
  deploy_alert_last_finished_at: minutesAgo(3),
  deploy_alert_running_since: null,
  client_error_alert_job_exists: true,
  client_error_alert_job_active: true,
  client_error_alert_last_started_at: minutesAgo(2),
  client_error_alert_last_status: "succeeded",
  client_error_alert_last_finished_at: minutesAgo(2),
  client_error_alert_running_since: null,
  deploy_verdict_kind: null,
  deploy_verdict_since: minutesAgo(7),
  deploy_verdict_alert_at: null,
  client_error_jump: false,
  client_error_alert_at: null,
  drill_probes: 0,
  drill_alerts: 0,
  drill_client_alerts: 0,
  drill_events: 0,
  watch_last_attempted_at: minutesAgo(4),
};

describe("alert pipeline health", () => {
  it("passes when both jobs fired recently and there is nothing to deliver", () => {
    const verdict = evaluateAlertPipelineHealth(healthy, { now });
    expect(verdict.ok).toBe(true);
    expect(verdict.line).toContain("Both alert jobs are firing");
    expect(verdict.line).toContain("nothing to deliver");
  });

  it("passes when a bad verdict has an alert inside its repeat window", () => {
    const verdict = evaluateAlertPipelineHealth(
      {
        ...healthy,
        deploy_verdict_kind: "behind",
        deploy_verdict_since: minutesAgo(90),
        deploy_verdict_alert_at: minutesAgo(60),
      },
      { now },
    );
    expect(verdict.ok).toBe(true);
    expect(verdict.line).toContain("behind");
    expect(verdict.line).toContain("has an alert behind it");
  });

  it("fails when an alert job is not scheduled", () => {
    const verdict = evaluateAlertPipelineHealth(
      { ...healthy, deploy_alert_job_exists: false },
      { now },
    );
    expect(verdict.ok).toBe(false);
    expect(verdict.problems.join(" ")).toContain("not scheduled");
    expect(verdict.problems.join(" ")).toContain("deploy-health-alert");
  });

  it("fails when an alert job is paused", () => {
    const verdict = evaluateAlertPipelineHealth(
      { ...healthy, client_error_alert_job_active: false },
      { now },
    );
    expect(verdict.ok).toBe(false);
    expect(verdict.problems.join(" ")).toContain("paused");
    expect(verdict.problems.join(" ")).toContain("client-error-alert");
  });

  it("fails when an alert job stopped firing", () => {
    const verdict = evaluateAlertPipelineHealth(
      { ...healthy, deploy_alert_last_started_at: minutesAgo(JOB_SILENCE_MINUTES + 10) },
      { now },
    );
    expect(verdict.ok).toBe(false);
    expect(verdict.problems.join(" ")).toContain("stopped firing");
    expect(verdict.problems.join(" ")).toContain("not reaching anyone");
  });

  it("fails when an alert job has never run", () => {
    const verdict = evaluateAlertPipelineHealth(
      {
        ...healthy,
        client_error_alert_last_started_at: null,
        client_error_alert_last_status: null,
      },
      { now },
    );
    expect(verdict.ok).toBe(false);
    expect(verdict.problems.join(" ")).toContain("never run");
  });

  it("fails when the last completed run failed", () => {
    const verdict = evaluateAlertPipelineHealth(
      { ...healthy, deploy_alert_last_status: "failed" },
      { now },
    );
    expect(verdict.ok).toBe(false);
    expect(verdict.problems.join(" ")).toContain("last completed run failed");
  });

  it("fails when a run is hung", () => {
    const verdict = evaluateAlertPipelineHealth(
      { ...healthy, client_error_alert_running_since: minutesAgo(30) },
      { now },
    );
    expect(verdict.ok).toBe(false);
    expect(verdict.problems.join(" ")).toContain("hung");
  });

  it("fails a bad verdict that has never been attempted", () => {
    const verdict = evaluateAlertPipelineHealth(
      {
        ...healthy,
        deploy_verdict_kind: "unreachable",
        deploy_verdict_since: minutesAgo(40),
        deploy_verdict_alert_at: null,
      },
      { now },
    );
    expect(verdict.ok).toBe(false);
    expect(verdict.problems.join(" ")).toContain("no unreachable alert has ever been attempted");
  });

  it("does not judge a verdict the job has not had time to send", () => {
    const verdict = evaluateAlertPipelineHealth(
      {
        ...healthy,
        deploy_verdict_kind: "broken",
        deploy_verdict_since: minutesAgo(VERDICT_GRACE_MINUTES - 4),
        deploy_verdict_alert_at: null,
      },
      { now },
    );
    expect(verdict.ok).toBe(true);
  });

  it("fails a verdict whose alert is past the repeat window", () => {
    const verdict = evaluateAlertPipelineHealth(
      {
        ...healthy,
        deploy_verdict_kind: "behind",
        deploy_verdict_since: minutesAgo(600),
        deploy_verdict_alert_at: minutesAgo(REPEAT_WINDOW_MINUTES + 30),
      },
      { now },
    );
    expect(verdict.ok).toBe(false);
    expect(verdict.problems.join(" ")).toContain("past the six-hour repeat");
  });

  it("fails a client-error jump that was never sent", () => {
    const verdict = evaluateAlertPipelineHealth(
      { ...healthy, client_error_jump: true, client_error_alert_at: null },
      { now },
    );
    expect(verdict.ok).toBe(false);
    expect(verdict.problems.join(" ")).toContain("no client-error alert has ever been attempted");
  });

  it("passes a client-error jump that was sent inside the repeat window", () => {
    const verdict = evaluateAlertPipelineHealth(
      { ...healthy, client_error_jump: true, client_error_alert_at: minutesAgo(45) },
      { now },
    );
    expect(verdict.ok).toBe(true);
  });

  it("fails when an interrupted drill left rows behind", () => {
    const verdict = evaluateAlertPipelineHealth(
      {
        ...healthy,
        drill_probes: 1,
        drill_alerts: 1,
        drill_client_alerts: 1,
        drill_events: 1,
      },
      { now },
    );
    expect(verdict.ok).toBe(false);
    expect(verdict.problems.join(" ")).toContain("interrupted drill");
  });

  it("fails when an interrupted drill left only its counter behind", () => {
    const verdict = evaluateAlertPipelineHealth({ ...healthy, drill_events: 2 }, { now });
    expect(verdict.ok).toBe(false);
    expect(verdict.problems.join(" ")).toContain("2 client-error counter(s)");
    expect(verdict.problems.join(" ")).toContain("real rate leaves the counters out");
  });

  it("fails when the alert-job watcher has never run", () => {
    const verdict = evaluateAlertPipelineHealth(
      { ...healthy, watch_last_attempted_at: null },
      { now },
    );
    expect(verdict.ok).toBe(false);
    expect(verdict.problems.join(" ")).toContain("watcher has never run");
  });

  it("fails when the alert-job watcher stopped", () => {
    const verdict = evaluateAlertPipelineHealth(
      { ...healthy, watch_last_attempted_at: minutesAgo(JOB_SILENCE_MINUTES + 30) },
      { now },
    );
    expect(verdict.ok).toBe(false);
    expect(verdict.problems.join(" ")).toContain("watcher last ran");
    expect(verdict.problems.join(" ")).toContain("only be seen at the next push");
  });

  it("reads a view that has no row as nothing having run", () => {
    const verdict = evaluateAlertPipelineHealth(undefined, { now });
    expect(verdict.ok).toBe(false);
    expect(verdict.problems.join(" ")).toContain("never run");
  });
});
