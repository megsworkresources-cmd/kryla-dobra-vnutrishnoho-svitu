export const DEFAULT_HOURLY_MAX: number;
export const DEFAULT_DAILY_MAX: number;

export interface SignupVerdict {
  ok: boolean;
  problems: string[];
}

export function signupVerdict(inputs: {
  lastHour: number;
  lastDay: number;
  hourlyMax?: number;
  dailyMax?: number;
}): SignupVerdict;

export function threshold(value: string | undefined, fallback: number): number;
