/** Types for scripts/deploy-health-probe-core.mjs, so tests can import the evaluator. */

export const PROBE_MAX_AGE_HOURS: number;
export const BEHIND_GRACE_MINUTES: number;

export interface DeployProbeHealth {
  ok: boolean;
  problems: string[];
  line: string;
}

export function evaluateDeployProbeHealth(inputs?: {
  lastStatus?: string | null;
  lastProbeAt?: string | null;
  lastCheckedAt?: string | null;
  lastDeployedCommit?: string | null;
  lastMainCommit?: string | null;
  lastMainCommittedAt?: string | null;
  lastDetail?: string | null;
  probes24h?: number;
  inSync24h?: number;
  now?: number;
  maxAgeHours?: number;
  behindGraceMinutes?: number;
}): DeployProbeHealth;
