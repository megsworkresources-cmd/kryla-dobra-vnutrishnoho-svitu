import { describe, expect, it } from "vitest";
import { parseRange, rangeResponse } from "../../scripts/serve-build.mjs";

// A real film's size, so "past the end" means something a browser could actually ask for.
const SIZE = 685_549;

describe("parseRange", () => {
  it("accepts a closed range", () => {
    expect(parseRange("bytes=0-1023", SIZE)).toEqual({ start: 0, end: 1023 });
  });

  it("accepts an open-ended range and reads to the last byte", () => {
    expect(parseRange(`bytes=${SIZE - 10}-`, SIZE)).toEqual({ start: SIZE - 10, end: SIZE - 1 });
  });

  it("accepts a suffix range and reads the last bytes", () => {
    expect(parseRange("bytes=-2048", SIZE)).toEqual({ start: SIZE - 2048, end: SIZE - 1 });
    // A suffix longer than the file is the whole file, not a refusal.
    expect(parseRange("bytes=-999999999", SIZE)).toEqual({ start: 0, end: SIZE - 1 });
  });

  it("clamps an end past the file instead of refusing it", () => {
    expect(parseRange("bytes=0-999999999", SIZE)).toEqual({ start: 0, end: SIZE - 1 });
  });

  it("refuses a range that starts past the end, runs backwards or names no bytes", () => {
    expect(parseRange(`bytes=${SIZE}-`, SIZE)).toBeNull();
    expect(parseRange("bytes=999999999-", SIZE)).toBeNull();
    expect(parseRange("bytes=10-5", SIZE)).toBeNull();
    expect(parseRange("bytes=-0", SIZE)).toBeNull();
    expect(parseRange("bytes=", SIZE)).toBeNull();
    expect(parseRange("bytes=abc", SIZE)).toBeNull();
    expect(parseRange("items=0-1", SIZE)).toBeNull();
    expect(parseRange(undefined, SIZE)).toBeNull();
  });
});

describe("rangeResponse", () => {
  it("answers 200 with the whole file when nothing is asked for", () => {
    expect(rangeResponse(undefined, SIZE)).toEqual({ status: 200 });
    expect(rangeResponse("", SIZE)).toEqual({ status: 200 });
  });

  it("answers 206 with the bytes a film asks for", () => {
    expect(rangeResponse("bytes=0-1023", SIZE)).toEqual({ status: 206, start: 0, end: 1023 });
    expect(rangeResponse(`bytes=${SIZE - 10}-`, SIZE)).toEqual({
      status: 206,
      start: SIZE - 10,
      end: SIZE - 1,
    });
    expect(rangeResponse("bytes=-2048", SIZE)).toEqual({
      status: 206,
      start: SIZE - 2048,
      end: SIZE - 1,
    });
  });

  it("answers 416 for a range it cannot satisfy", () => {
    expect(rangeResponse("bytes=999999999-", SIZE)).toEqual({ status: 416 });
    expect(rangeResponse("bytes=10-5", SIZE)).toEqual({ status: 416 });
    expect(rangeResponse("bytes=abc", SIZE)).toEqual({ status: 416 });
  });
});
