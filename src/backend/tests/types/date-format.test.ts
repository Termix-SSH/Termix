import { describe, expect, it } from "vitest";
import {
  AUTO_DATE_FORMAT,
  formatWith,
  intlLocale,
  parseDateFormat,
} from "../../../types/date-format.js";

const at = new Date("2026-03-04T15:06:07Z");
const context = (prefs = {}, locale = "en") => ({
  locale,
  prefs: { ...AUTO_DATE_FORMAT, ...prefs },
  zone: "UTC",
});

describe("parseDateFormat", () => {
  it("falls back to Automatic for anything unknown", () => {
    for (const saved of [null, "", "nonsense", "3", '{"hour":"13"}'])
      expect(parseDateFormat(saved)).toEqual(AUTO_DATE_FORMAT);
    expect(parseDateFormat({ order: "ddmm", zone: "Mars/Base" })).toEqual(
      AUTO_DATE_FORMAT,
    );
  });

  it("keeps what it knows", () => {
    const prefs = {
      hour: "24",
      order: "ymd",
      zone: "Europe/Paris",
      seenZone: "America/Chicago",
    };
    expect(parseDateFormat(JSON.stringify(prefs))).toEqual(prefs);
  });
});

describe("intlLocale", () => {
  it("turns Termix codes into Intl locales", () => {
    expect(intlLocale("zh_CN")).toBe("zh-CN");
    expect(intlLocale("no")).toBe("nb");
    expect(intlLocale(undefined)).toBe("en");
    expect(intlLocale("not a locale")).toBe("en");
  });
});

describe("formatWith", () => {
  it("follows the language when Automatic", () => {
    expect(formatWith(context(), at, {}, {})).toBe("3/4/2026, 3:06 PM");
    expect(formatWith(context({}, "de"), at, {}, {})).toBe("4.3.2026, 15:06");
  });

  it("follows the picked clock, order and zone", () => {
    const picked = context({ hour: "24", order: "dmy", zone: "Asia/Tokyo" });
    expect(formatWith(picked, at, {}, { seconds: true })).toBe(
      "05/03/2026, 00:06:07",
    );
    expect(formatWith(context({ order: "ymd" }), at, {}, null)).toBe(
      "2026-03-04",
    );
    expect(
      formatWith(context({ order: "mdy" }), at, { month: "short" }, null),
    ).toBe("Mar 4 2026");
    expect(formatWith(context({ hour: "12" }, "de"), at, null, {})).toMatch(
      /3:06/,
    );
  });

  it("writes a weekday alone", () => {
    const style = { weekday: "long", month: null, day: false, year: false };
    for (const order of ["auto", "dmy"])
      expect(formatWith(context({ order }), at, style as never, null)).toBe(
        "Wednesday",
      );
  });

  it("adds the zone's name and returns nothing for a bad date", () => {
    expect(formatWith(context(), at, null, { zone: true })).toContain("UTC");
    expect(formatWith(context(), new Date("x"), {}, {})).toBe("");
  });
});
