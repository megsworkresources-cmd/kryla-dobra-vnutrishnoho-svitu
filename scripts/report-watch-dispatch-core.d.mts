export const DISPATCH_MAX_AGE_HOURS: number;

export interface DispatchHealth {
  ok: boolean;
  waiting: number;
  problems: string[];
  line: string;
}

export function evaluateDispatchHealth(inputs?: {
  waiting?: number;
  lastStatus?: string | null;
  lastAttemptAt?: string | null;
  lastDispatchAt?: string | null;
  now?: number;
  maxAgeHours?: number;
}): DispatchHealth;
