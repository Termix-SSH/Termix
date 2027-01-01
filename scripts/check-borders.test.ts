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
  unread: [53, 116, 240, 0.08] as Color,
  fg: [223, 225, 229, 1] as Color,
  "fg-dim": [168, 171, 179, 1] as Color,
  link: [107, 155, 250, 1] as Color,
  scrollbar: [90, 93, 99, 1] as Color,
  overlay: [0, 0, 0, 0.6] as Color,
  group: [49, 51, 55, 1] as Color,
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
    floatRoot: number;
    scroll: object | null;
    stickyHead: boolean;
    pinnedCell: boolean;
    radius: number[];
    control: boolean;
    fillsWidth: boolean;
    fillsParent: boolean;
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
    floatRoot: extra.floatRoot,
    area: extra.area ?? null,
    areaBg: extra.area ? bg : null,
    bg,
    borders: extra.borders ?? [],
    shadows: extra.shadows ?? [],
    scroll: extra.scroll ?? null,
    stickyHead: extra.stickyHead,
    pinnedCell: extra.pinnedCell,
    skipBg: false,
    radius: extra.radius,
    control: extra.control ?? false,
    fillsWidth: extra.fillsWidth ?? false,
    fillsParent: extra.fillsParent ?? false,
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

  it("takes the group color as a theme background", () => {
    expect(kinds([box([0, 0, 10, 10], { bg: tokens.group })])).toEqual([]);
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

  it("checks rows against a sticky header at rest but allows them to pass under it", () => {
    const check = (atStartY: boolean) => {
      const scroll = { id: 1, y: true, atStartY, rect: VIEW };
      return kinds([
        box([0, 0, 500, 30], {
          stickyHead: true,
          scroll,
          borders: [line("bottom")],
        }),
        box([0, 31, 500, 50], { scroll, borders: [line("top")] }),
      ]);
    };
    expect(check(true)).toContain("double-line");
    expect(check(false)).not.toContain("double-line");
  });

  it("lets a badge's sides pass under a sticky header while scrolled", () => {
    const check = (atStartY: boolean) => {
      const scroll = { id: 1, y: true, atStartY, rect: VIEW };
      return kinds([
        box([0, 0, 500, 30], {
          stickyHead: true,
          scroll,
          borders: [line("bottom")],
        }),
        box([100, 31.6, 160, 50], {
          scroll,
          borders: [line("top"), line("bottom"), line("left"), line("right")],
          radius: [4, 4, 4, 4],
        }),
      ]);
    };
    expect(check(true).length).toBeGreaterThan(0);
    expect(check(false)).toEqual([]);
  });

  it("allows a pinned last cell to cover the cell under it", () => {
    const check = (pinnedCell: boolean, top: number) =>
      kinds([
        box([0, 0, 500, 40], { borders: [line("bottom")] }),
        box([400, top, 560, 40 + top], {
          pinnedCell,
          borders: [line("bottom")],
        }),
      ]);
    expect(check(true, 0)).not.toContain("double-line");
    expect(check(true, 2)).toContain("double-line");
    expect(check(false, 0)).toContain("double-line");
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
  it("fails square corners on a boxed part, a float and a filled control", () => {
    const all4 = ["top", "right", "bottom", "left"].map((s) => line(s));
    expect(
      kinds([
        box([300, 100, 500, 200], { borders: all4, radius: [0, 0, 0, 0] }),
      ]),
    ).toEqual(["square-corner"]);
    expect(
      kinds([
        box([300, 100, 500, 200], {
          area: "float",
          layer: "float",
          bg: tokens.frame,
          borders: all4,
          radius: [6, 6, 6, 6],
        }),
      ]),
    ).toEqual([]);
    expect(
      kinds([
        box([300, 100, 500, 200], {
          area: "float",
          layer: "float",
          bg: tokens.frame,
          borders: all4,
          radius: [6, 0, 6, 6],
        }),
      ]),
    ).toEqual(["square-corner"]);
    expect(
      kinds([
        box([300, 100, 380, 128], {
          bg: tokens.hover,
          control: true,
          radius: [0, 0, 0, 0],
        }),
      ]),
    ).toEqual(["square-corner"]);
  });

  it("allows square middle items of a joined button group", () => {
    const all4 = ["top", "right", "bottom", "left"].map((s) => line(s));
    const item = box([300, 100, 380, 128], {
      bg: tokens.selected,
      control: true,
      borders: all4,
      radius: [0, 0, 0, 0],
    });
    expect(kinds([item])).toEqual(["square-corner"]);
    item.inGroup = true;
    expect(kinds([item])).toEqual([]);
  });

  it("allows square rows, edge to edge panes and boxes with no corner data", () => {
    const all4 = ["top", "right", "bottom", "left"].map((s) => line(s));
    // A selected row as wide as its list.
    expect(
      kinds([
        box([0, 100, 250, 130], {
          bg: tokens.selected,
          control: true,
          fillsWidth: true,
          radius: [0, 0, 0, 0],
        }),
      ]),
    ).toEqual([]);
    // A boxed pane that fills its parent.
    expect(
      kinds([
        box([250, 0, 1000, 800], {
          borders: all4,
          fillsParent: true,
          radius: [0, 0, 0, 0],
        }),
      ]),
    ).toEqual([]);
    // Older data without corners is not judged.
    expect(kinds([box([300, 100, 500, 200], { borders: all4 })])).toEqual([]);
  });
  it("fails a field on the color under it and keeps one that stands out", () => {
    const run = (bg: Color, under: Color) =>
      analyzeBoxes({
        tokens,
        boxes: [],
        fields: [{ desc: "input", bg, under }],
      }).map((fault) => fault.kind);
    expect(run(tokens.content, tokens.content)).toEqual(["field-background"]);
    expect(run(tokens.content, tokens.frame)).toEqual([]);
  });

  it("fails menu labels that start at different places", () => {
    const run = (starts: number[]) =>
      analyzeBoxes({
        tokens,
        boxes: [],
        menus: [{ desc: "menu", starts }],
      }).map((fault) => fault.kind);
    expect(run([332, 332, 333])).toEqual([]);
    expect(run([332, 308, 332])).toEqual(["menu-align"]);
    expect(run([308])).toEqual([]);
  });

  it("knows the tint of an unread row, and no other see through color", () => {
    const row = (bg: Color) => kinds([box([0, 0, 300, 30], { bg })]);
    expect(row(tokens.unread)).toEqual([]);
    expect(row([53, 116, 240, 0.4])).toEqual(["background"]);
  });

  it("takes the window edge as the line of a sheet as wide as the window", () => {
    const viewport = { left: 0, top: 0, right: 390, bottom: 844 };
    const run = (rect: [number, number, number, number]) =>
      analyzeBoxes({
        tokens,
        boxes: [
          box(rect, {
            area: "float",
            layer: "float",
            bg: tokens.frame,
            borders: [line("top")],
            radius: [0, 0, 0, 0],
          }),
        ],
        viewport,
      }).map((fault) => fault.kind);
    expect(run([0, 422, 390, 844])).toEqual([]);
    // One that stops short of the edges still needs its lines and corners.
    expect(run([10, 422, 380, 844])).toEqual(
      expect.arrayContaining(["float-line", "square-corner"]),
    );
  });

  it("reads two lines close by only inside one float", () => {
    const float = (left: number, floatRoot: number) =>
      box([left, 10, left + 200, 100], {
        layer: "float",
        floatRoot,
        borders: [line("left")],
      });
    expect(kinds([float(100, 0), float(101.5, 0)])).toContain("double-line");
    expect(kinds([float(100, 0), float(101.5, 1)])).not.toContain(
      "double-line",
    );
  });
});
