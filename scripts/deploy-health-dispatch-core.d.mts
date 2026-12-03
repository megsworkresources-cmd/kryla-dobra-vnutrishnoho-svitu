/** Types for scripts/deploy-health-dispatch-core.mjs, so tests can import the evaluator. */

export const DISPATCH_MAX_AGE_HOURS: number;

export interface DeployDispatchHealth {
  ok: boolean;
  problems: string[];
  line: string;
}

export function evaluateDeployDispatchHealth(inputs?: {
  lastStatus?: string | null;
  lastAttemptAt?: string | null;
  lastDispatchAt?: string | null;
  dispatches24h?: number;
  now?: number;
  maxAgeHours?: number;
}): DeployDispatchHealth;
