import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { formatBytes, formatRate, splitDuration, timeAgo } from "@/lib/format";

describe("sizes", () => {
  it("shows one decimal below ten unless told otherwise", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(formatBytes(50 * 1024)).toBe("50 KB");
    expect(formatBytes(50 * 1024, { digits: 1 })).toBe("50.0 KB");
    expect(formatBytes(3 * 1024 ** 3, { iec: true, digits: 2 })).toBe(
      "3.00 GiB",
    );
    expect(formatRate(2.5 * 1024 ** 2)).toBe("2.5 MB/s");
  });
});

it("splits seconds into days, hours, minutes and seconds", () => {
  expect(splitDuration(90_061)).toEqual({
    days: 1,
    hours: 1,
    minutes: 1,
    seconds: 1,
  });
});

describe("timeAgo", () => {
  beforeEach(() => vi.useFakeTimers({ now: Date.UTC(2026, 9, 10, 12, 0, 0) }));
  afterEach(() => vi.useRealTimers());

  it("reads a server time without a zone as UTC", () => {
    expect(timeAgo("2026-10-10 11:55:00", "en")).toBe("5 minutes ago");
    expect(timeAgo("2026-10-10T09:00:00Z", "en", "narrow")).toBe("3h ago");
    expect(timeAgo("nonsense", "en")).toBe("");
  });

  it("uses the user's language", () => {
    expect(timeAgo("2026-10-10 10:00:00", "de")).toBe("vor 2 Stunden");
  });
});
