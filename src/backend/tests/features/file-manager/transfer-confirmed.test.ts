import { beforeEach, describe, expect, it } from "vitest";
import {
  confirmBytes,
  confirmSegment,
  confirmedBytes,
  finishedSegments,
  forgetConfirmed,
  safeResumeOffset,
} from "../../../features/file-manager/transfer-confirmed.js";

const SEG = 256;
const SIZE = SEG * 4;

describe("transfer confirmed bytes", () => {
  beforeEach(() => {
    forgetConfirmed("t1");
    forgetConfirmed("t2");
  });

  it("never resumes past the confirmed bytes, even when the file is full size", () => {
    // Lanes wrote later segments first, so the file is full size with a hole.
    confirmSegment("t1", "/d/f", 3, SEG, SIZE);
    expect(safeResumeOffset("t1", "/d/f", SIZE)).toBe(0);
    expect(confirmedBytes("t1", "/d/f")).toBe(0);
  });

  it("confirms only the unbroken run of segments from the start", () => {
    confirmSegment("t1", "/d/f", 1, SEG, SIZE);
    confirmSegment("t1", "/d/f", 3, SEG, SIZE);
    expect(confirmedBytes("t1", "/d/f")).toBe(0);
    confirmSegment("t1", "/d/f", 0, SEG, SIZE);
    expect(confirmedBytes("t1", "/d/f")).toBe(SEG * 2);
    confirmSegment("t1", "/d/f", 2, SEG, SIZE);
    expect(confirmedBytes("t1", "/d/f")).toBe(SIZE);
    expect([...finishedSegments("t1", "/d/f")].sort()).toEqual([0, 1, 2, 3]);
  });

  it("caps the last segment at the file size", () => {
    const size = SEG * 2 + 10;
    for (const i of [0, 1, 2]) confirmSegment("t1", "/d/f", i, SEG, size);
    expect(confirmedBytes("t1", "/d/f")).toBe(size);
  });

  it("uses the smaller of file size and confirmed bytes", () => {
    confirmBytes("t1", "/d/f", 500);
    expect(safeResumeOffset("t1", "/d/f", 300)).toBe(300);
    expect(safeResumeOffset("t1", "/d/f", 900)).toBe(500);
  });

  it("only moves confirmed bytes forward", () => {
    confirmBytes("t1", "/d/f", 500);
    confirmBytes("t1", "/d/f", 100);
    expect(confirmedBytes("t1", "/d/f")).toBe(500);
  });

  it("keeps transfers and files apart and forgets one transfer", () => {
    confirmBytes("t1", "/d/a", 10);
    confirmBytes("t1", "/d/b", 20);
    confirmBytes("t2", "/d/a", 30);
    confirmSegment("t1", "/d/a", 2, SEG, SIZE);
    forgetConfirmed("t1");
    expect(confirmedBytes("t1", "/d/a")).toBe(0);
    expect(confirmedBytes("t1", "/d/b")).toBe(0);
    expect(finishedSegments("t1", "/d/a").size).toBe(0);
    expect(confirmedBytes("t2", "/d/a")).toBe(30);
  });

  it("ignores copies without a transfer id", () => {
    confirmBytes(undefined, "/d/f", 100);
    confirmSegment(undefined, "/d/f", 0, SEG, SIZE);
    expect(confirmedBytes(undefined, "/d/f")).toBe(0);
    expect(safeResumeOffset(undefined, "/d/f", 100)).toBe(0);
    expect(finishedSegments(undefined, "/d/f").size).toBe(0);
  });
});
