export const RETENTION_DAYS: number;
export const MAX_RETENTION_DAYS: number;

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
