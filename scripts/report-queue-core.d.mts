export interface ReportQueueVerdict {
  unreadable: boolean;
  unreviewed: number;
  oldestDays: number;
  message: string;
}

export function evaluateReportQueue(inputs?: {
  unreviewed?: number;
  oldestUnreviewedDays?: number;
}): ReportQueueVerdict;
