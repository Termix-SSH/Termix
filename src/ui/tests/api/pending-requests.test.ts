import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  requestEnded,
  requestMark,
  requestStarted,
  whenRequestsSettle,
} from "@/api/pending-requests";

describe("waiting for requests to settle", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("waits for the last of a chain, and not for older requests", () => {
    const older = requestStarted();
    const done = vi.fn();
    whenRequestsSettle(requestMark(), done, { quietMs: 50, maxMs: 1000 });
    const first = requestStarted();
    vi.advanceTimersByTime(200);
    expect(done).not.toHaveBeenCalled();
    requestEnded(first);
    const second = requestStarted();
    vi.advanceTimersByTime(200);
    expect(done).not.toHaveBeenCalled();
    requestEnded(second);
    vi.advanceTimersByTime(50);
    expect(done).toHaveBeenCalledOnce();
    requestEnded(older);
  });

  it("gives up on a request that never answers", () => {
    const done = vi.fn();
    whenRequestsSettle(requestMark(), done, { quietMs: 50, maxMs: 1000 });
    const stuck = requestStarted();
    vi.advanceTimersByTime(1000);
    expect(done).toHaveBeenCalledOnce();
    requestEnded(stuck);
    vi.advanceTimersByTime(1000);
    expect(done).toHaveBeenCalledOnce();
  });
});
