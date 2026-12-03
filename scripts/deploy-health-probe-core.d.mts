/** Types for scripts/deploy-health-probe-core.mjs, so tests can import the evaluator. */

/** A probe older than this means the hourly job stopped firing or settling. */
export declare const PROBE_MAX_AGE_HOURS: number;

/** A commit this recent may still be building; `behind` is a failure after it. */
export declare const BEHIND_GRACE_MINUTES: number;

export declare function evaluateDeployProbeHealth(inputs?: {
  lastStatus?: string | null;
  lastProbeAt?: string | null;
  lastCheckedAt?: string | null;
  lastDeployedCommit?: string | null;
  lastMainCommit?: string | null;
  lastMainCommittedAt?: string | null;
  lastDetail?: string | null;
  probes24h?: number;
  inSync24h?: number;
  alertChannel?: boolean | null;
  lastAlertStatus?: string | null;
  now?: number;
  maxAgeHours?: number;
  behindGraceMinutes?: number;
}): { ok: boolean; problems: string[]; line: string };
