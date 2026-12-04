/** Types for scripts/deploy-alert-health-core.mjs, so tests can import the evaluator. */

/** Four missed slots of a five-minute job; one slow or dropped run is absorbed. */
export declare const JOB_SILENCE_MINUTES: number;

/** Both alert functions finish in seconds; a run still open after this is hung. */
export declare const JOB_STUCK_MINUTES: number;

/** A fresh verdict gets two slots before it is late. */
export declare const VERDICT_GRACE_MINUTES: number;

/** The functions' own six-hour repeat window, plus half an hour of slack. */
export declare const REPEAT_WINDOW_MINUTES: number;

export declare function evaluateAlertPipelineHealth(
  row?: Record<string, unknown>,
  options?: { now?: number },
): { ok: boolean; problems: string[]; line: string };
