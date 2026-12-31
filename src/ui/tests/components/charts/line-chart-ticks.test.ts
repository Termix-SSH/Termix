import { describe, it, expect } from "vitest";
import {
  formatTimestamp,
  pickXTicks,
} from "../../../components/charts/x-ticks";
import { setDateFormatPrefs } from "../../../lib/format";
import { AUTO_DATE_FORMAT } from "../../../../types/date-format";

const live = (n: number) =>
  Array.from({ length: n }, (_, i) =>
    new Date(Date.UTC(2026, 10, 4, 15, 37, i * 2)).toISOString(),
  );

describe("pickXTicks", () => {
  it("follows the clock the person picked", () => {
    const [timestamp] = live(1);
    setDateFormatPrefs({ ...AUTO_DATE_FORMAT, hour: "12" });
    expect(formatTimestamp(timestamp, 0)).toMatch(/AM|PM/);
    setDateFormatPrefs({ ...AUTO_DATE_FORMAT, hour: "24" });
    expect(formatTimestamp(timestamp, 0)).toMatch(/^\d{2}:\d{2}:\d{2}$/);
    setDateFormatPrefs(null);
  });

  it("returns nothing without two points or width", () => {
    expect(pickXTicks(live(1), 0, 300)).toEqual([]);
    expect(pickXTicks(live(5), 8000, 0)).toEqual([]);
  });

  it("uses up to five labels on a wide chart", () => {
    const ts = live(60);
    expect(pickXTicks(ts, 118_000, 900)).toHaveLength(5);
  });

  it("fits fewer labels on a narrow chart and keeps the newest", () => {
    const ts = live(60);
    const ticks = pickXTicks(ts, 118_000, 220);
    expect(ticks.length).toBeLessThan(5);
    expect(ticks[ticks.length - 1]).toBe(59);
  });

  it("never lets labels touch", () => {
    for (const w of [120, 180, 220, 260, 300, 400, 600]) {
      for (const n of [2, 3, 4, 5, 8, 60]) {
        const ts = live(n);
        const range = (n - 1) * 2000;
        const ticks = pickXTicks(ts, range, w);
        const labelW = 11 * 6.2;
        const boxes = ticks.map((i) => {
          const x = (i / (n - 1)) * w;
          if (i === 0) return [x, x + labelW];
          if (i === n - 1) return [x - labelW, x];
          return [x - labelW / 2, x + labelW / 2];
        });
        for (let k = 1; k < boxes.length; k++) {
          expect(boxes[k][0]).toBeGreaterThanOrEqual(boxes[k - 1][1]);
        }
      }
    }
  });
});

describe("pickXTicks by time", () => {
  it("keeps labels apart when points bunch up at the end", () => {
    const ts = [
      "2026-12-15T17:57:31Z",
      "2026-12-15T17:57:35Z",
      "2026-12-15T17:57:37Z",
    ];
    const positions = [0, 4 / 6, 1];
    const ticks = pickXTicks(ts, 6000, 220, undefined, positions);
    expect(ticks).toEqual([0, 2]);
  });
});
