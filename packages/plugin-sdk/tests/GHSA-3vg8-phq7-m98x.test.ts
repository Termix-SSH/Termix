import { describe, expect, it } from "vitest";
import { parseBoots } from "../src/host-scripts/journal";
import { parseOpenRcList } from "../src/host-scripts/openrc";
import { parseTimers, parseUnitList } from "../src/host-scripts/systemd";

const fill = (text: string) => text.repeat(Math.ceil(400_000 / text.length));
const tabs = fill("\t");

describe("GHSA-3vg8-phq7-m98x text from a host never keeps a plugin busy", () => {
  it.each<[string, () => unknown]>([
    ["starts", () => parseBoots(`0 ${"a".repeat(32)} Mon a b c${tabs}`)],
    ["services", () => parseUnitList(`a.service b c d${tabs}\rx\ry`)],
    [
      "run levels",
      () => parseOpenRcList(`@@TERMIX_RUNLEVELS@@a |${tabs}\rx\ry`),
    ],
    [
      "a timer",
      () => parseTimers(`Id=a.timer\nTimersCalendar=${fill("{{0=:")}`),
    ],
  ])("reads %s at once", (_name, run) => {
    const from = performance.now();
    run();
    expect(performance.now() - from).toBeLessThan(1500);
  });

  it("still reads both times of a start", () => {
    const id = "a".repeat(32);
    const boots = (gap: string) =>
      parseBoots(
        ` -1 ${id} Mon 2026-12-28 08:00:00 CST${gap}Tue 2026-12-29 09:00:00 CST`,
      );
    expect(boots(" ")[0]).toMatchObject({ offset: -1, id });
    expect(boots("\u2014")).toEqual(boots(" "));
  });
});
