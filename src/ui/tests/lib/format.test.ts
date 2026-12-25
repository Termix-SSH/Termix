import i18n from "i18next";
import { AUTO_DATE_FORMAT } from "@/types/date-format";
import {
  formatClock,
  formatDate,
  formatDateTime,
  formatTime,
  setDateFormatPrefs,
  timeZone,
} from "@/lib/format";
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

  it("moves to the next unit when the number rounds up to 1024", () => {
    expect(formatBytes(1024 ** 2 - 1)).toBe("1.0 MB");
    expect(formatBytes(1024 ** 3 - 1, { digits: 2 })).toBe("1.00 GB");
    expect(formatRate(1024 ** 2 - 1)).toBe("1.0 MB/s");
    expect(formatBytes(1023.6)).toBe("1.0 KB");
    expect(formatBytes(1023)).toBe("1023 B");
    expect(formatBytes(1023 * 1024)).toBe("1023 KB");
  });

  it("drops the decimal when a size rounds up to ten", () => {
    expect(formatBytes(10 * 1024 - 1)).toBe("10 KB");
    expect(formatBytes(9.9 * 1024)).toBe("9.9 KB");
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

describe("dates follow the settings", () => {
  const at = "2026-03-04 15:06:07";

  afterEach(() => setDateFormatPrefs(null));

  it("writes server stamps, epochs and nothing", () => {
    setDateFormatPrefs({ hour: "24", order: "ymd", zone: "UTC" });
    expect(formatDateTime(at)).toBe("2026-03-04, 15:06");
    expect(formatDate(Date.UTC(2026, 2, 4))).toBe("2026-03-04");
    expect(formatTime(at, { seconds: true })).toBe("15:06:07");
    expect(formatTime(at, { timeZone: "Asia/Tokyo" })).toBe("00:06");
    expect(formatTime(at, { hour: "12" })).toBe("3:06 PM");
    expect(formatClock(9, 0)).toBe("09:00");
    expect(timeZone()).toBe("UTC");
    expect(formatDateTime(null)).toBe("");
  });

  it("repaints when the pick changes, and only then", () => {
    const repaint = vi.fn();
    i18n.on("languageChanged", repaint);
    setDateFormatPrefs(AUTO_DATE_FORMAT);
    setDateFormatPrefs(AUTO_DATE_FORMAT);
    i18n.off("languageChanged", repaint);
    expect(repaint).toHaveBeenCalledTimes(1);
  });
});
