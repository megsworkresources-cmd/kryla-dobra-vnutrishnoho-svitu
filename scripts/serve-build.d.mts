/** Types for scripts/serve-build.mjs, so the test can import the range decisions. */

/** The bytes a range asks for, inclusive at both ends. */
export interface ByteRange {
  start: number;
  end: number;
}

/** The whole file, one satisfied range, or a refusal. */
export type RangeResponse =
  { status: 200 } | { status: 206; start: number; end: number } | { status: 416 };

export declare function parseRange(header: string | undefined, size: number): ByteRange | null;

export declare function rangeResponse(header: string | undefined, size: number): RangeResponse;
