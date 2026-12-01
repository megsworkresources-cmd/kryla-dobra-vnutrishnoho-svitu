export const RETENTION_DAYS: number;
export const MAX_RETENTION_DAYS: number;
export const HEALTH_MAX_AGE_HOURS: number;

export interface RetentionHealth {
  ok: boolean;
  problems: string[];
  line: string | null;
}

export function evaluateRetentionHealth(inputs?: {
  status?: string;
  ranAt?: string | Date;
  retainDays?: number | string | null;
  expectedDays?: number;
  now?: Date;
  maxAgeHours?: number;
}): RetentionHealth;

export interface RetentionSummary {
  ok: boolean;
  lines: string[];
  problems: string[];
}

export function retainDays(value: string | number | undefined | null, fallback?: number): number;

export function retentionSummary(inputs: {
  deleted: number;
  unreviewed: number;
  oldestUnreviewedDays: number;
  retainDays?: number;
}): RetentionSummary;
