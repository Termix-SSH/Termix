import { describe, expect, it } from "vitest";
import { analyzeBoxes } from "./lib/borders-core.mjs";

type Color = [number, number, number, number];
const LINE: Color = [67, 69, 74, 1];
const tokens = {
  lineWidth: 1,
  content: [30, 31, 34, 1] as Color,
  frame: [43, 45, 48, 1] as Color,
  line: LINE,
  focus: [53, 116, 240, 1] as Color,
  accent: [53, 116, 240, 1] as Color,
  error: [242, 118, 123, 1] as Color,
  hover: [57, 59, 64, 1] as Color,
  selected: [46, 67, 110, 1] as Color,
  primary: [74, 77, 85, 1] as Color,
  ok: [111, 185, 120, 1] as Color,
  warn: [242, 197, 92, 1] as Color,
  fg: [223, 225, 229, 1] as Color,
  "fg-dim": [168, 171, 179, 1] as Color,
  link: [107, 155, 250, 1] as Color,
  scrollbar: [90, 93, 99, 1] as Color,
  overlay: [0, 0, 0, 0.6] as Color,
};
const VIEW = { left: 0, top: 0, right: 1000, bottom: 800 };

let next = 0;
function box(
  rect: [number, number, number, number],
  extra: Partial<{
    area: string;
    bg: Color;
    borders: { side: string; width: number; color: Color }[];
    shadows: object[];
    layer: string;
    scroll: object | null;
  }> = {},
) {
  const [left, top, right, bottom] = rect;
  const bg = extra.bg ?? tokens.content;
  return {
    id: next++,
    desc: `box${next}`,
    rect: { left, top, right, bottom },
    clip: VIEW,
    layer: extra.layer ?? "base",
    area: extra.area ?? null,
    areaBg: extra.area ? bg : null,
    bg,
    borders: extra.borders ?? [],
    shadows: extra.shadows ?? [],
    scroll: extra.scroll ?? null,
    skipBg: false,
  };
}
const line = (side: string, color: Color = LINE, width = 1) => ({
  side,
  width,
  color,
});
const kinds = (boxes: ReturnType<typeof box>[]) =>
  analyzeBoxes({ tokens, boxes }).map((fault) => fault.kind);

describe("check-borders analysis", () => {
  const side = () => box([0, 0, 250, 800], { area: "frame", bg: tokens.frame });

  it("passes a sidebar and main part with one line between", () => {
    expect(
      kinds([
        side(),
        box([250, 0, 1000, 800], { area: "content", borders: [line("left")] }),
      ]),
    ).toEqual([]);
  });

  it("fails a black line, a wide line and a see-through line", () => {
    expect(
      kinds([
        side(),
        box([250, 0, 1000, 800], {
          area: "content",
          borders: [line("left", [0, 0, 0, 1])],
        }),
      ]),
    ).toContain("line-color");
    expect(
      kinds([box([0, 0, 100, 100], { borders: [line("top", LINE, 2)] })]),
    ).toContain("line-width");
    expect(
      kinds([
        box([0, 0, 100, 100], { borders: [line("top", [67, 69, 74, 0.5])] }),
      ]),
    ).toContain("line-color");
  });

  it("fails two lines within 3 px", () => {
    expect(
      kinds([
        box([0, 0, 500, 40], { area: "content", borders: [line("bottom")] }),
        box([0, 40, 500, 70], { area: "content", borders: [line("top")] }),
      ]),
    ).toContain("double-line");
  });

  it("fails neighbors with no line and a float with no box line", () => {
    expect(
      kinds([side(), box([250, 0, 1000, 800], { area: "content" })]),
    ).toContain("missing-line");
    expect(
      kinds([
        box([10, 10, 200, 200], {
          area: "float",
          bg: tokens.frame,
          layer: "float",
          borders: [line("top"), line("left"), line("right")],
        }),
      ]),
    ).toEqual(["float-line"]);
  });

  it("fails a wrong area background, a raw background and shadows", () => {
    expect(
      kinds([box([0, 0, 250, 800], { area: "frame", bg: tokens.content })]),
    ).toContain("area-background");
    expect(kinds([box([0, 0, 10, 10], { bg: [1, 2, 3, 1] })])).toContain(
      "background",
    );
    const shadow = (blur: number, color: Color = [0, 0, 0, 0.5]) => ({
      color,
      x: 0,
      y: 1,
      blur,
      spread: 0,
      inset: false,
    });
    expect(kinds([box([0, 0, 10, 10], { shadows: [shadow(0)] })])).toContain(
      "line-shadow",
    );
    expect(kinds([box([0, 0, 10, 10], { shadows: [shadow(8)] })])).toContain(
      "shadow",
    );
    expect(
      kinds([
        box([0, 0, 10, 10], {
          layer: "float",
          shadows: [shadow(8), shadow(0, tokens.accent)],
        }),
      ]),
    ).toEqual([]);
  });

  it("fails a line that stops short of a corner", () => {
    expect(
      kinds([
        box([0, 0, 1000, 40], { borders: [line("bottom")] }),
        box([250, 42, 260, 800], { borders: [line("left")] }),
      ]),
    ).toContain("corner-gap");
  });
  it("skips lines that only meet a fixed line because of the scroll", () => {
    const scroller = (atStartY: boolean) => ({
      id: 0,
      x: false,
      y: true,
      rect: { left: 250, top: 40, right: 1000, bottom: 800 },
      atStartX: true,
      atEndX: true,
      atStartY,
      atEndY: false,
    });
    const page = (atStartY: boolean, top: number) => [
      side(),
      box([250, 0, 1000, 40], { area: "content", borders: [line("left")] }),
      box([250, 40, 1000, 800], {
        area: "content",
        borders: [line("left"), line("top")],
      }),
      box([300, top, 600, top + 28], {
        borders: ["top", "right", "bottom", "left"].map((s) => line(s)),
        scroll: scroller(atStartY),
      }),
    ];
    // Scrolled half way, a field passes under the top line.
    expect(kinds(page(false, 40.6))).toEqual([]);
    // Not scrolled, a field flush with the top line is a real double line.
    expect(kinds(page(true, 40.6))).toContain("double-line");
  });

  it("skips a box scrolled out of view but for a sliver", () => {
    const list = { left: 0, top: 0, right: 1000, bottom: 700 };
    const badge = box([900, 699.7, 960, 720], {
      borders: [line("top"), line("bottom"), line("left"), line("right")],
    });
    badge.clip = list;
    const bar = box([0, 700, 1000, 724], { borders: [line("top")] });
    expect(kinds([badge, bar])).not.toContain("double-line");
    badge.clip = VIEW;
    expect(kinds([badge, bar])).toContain("double-line");
  });
});
