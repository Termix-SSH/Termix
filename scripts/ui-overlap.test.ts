// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { findOverlaps, hiddenInDetails } from "./lib/overlap-core.mjs";

const box = (
  text: string,
  left: number,
  top: number,
  w = 100,
  h = 20,
  layer = 0,
) => ({
  text,
  layer,
  left,
  top,
  right: left + w,
  bottom: top + h,
});

describe("findOverlaps", () => {
  it("passes text side by side", () => {
    expect(findOverlaps([box("Name", 0, 0), box("Address", 110, 0)])).toEqual(
      [],
    );
  });

  it("finds text drawn over other text", () => {
    const faults = findOverlaps([box("Name", 0, 0), box("Badge", 20, 5)]);
    expect(faults).toEqual([
      { kind: "overlap", message: '"Name" and "Badge" overlap' },
    ]);
  });

  it("ignores a float over the page", () => {
    expect(
      findOverlaps([box("Name", 0, 0), box("Menu item", 0, 0, 100, 20, 1)]),
    ).toEqual([]);
  });

  it("ignores two lines of one wrapped text", () => {
    expect(
      findOverlaps([
        { ...box("Long text", 0, 0, 100, 30), node: 1 },
        { ...box("Long text", 0, 10, 100, 30), node: 1 },
      ]),
    ).toEqual([]);
  });

  it("ignores a small touch at the edges", () => {
    expect(findOverlaps([box("A", 0, 0), box("B", 98, 18)])).toEqual([]);
  });
});

describe("hiddenInDetails", () => {
  const make = (html: string) => {
    document.body.innerHTML = html;
    return (id: string) => document.getElementById(id) as Element;
  };

  it("hides the body of a closed details but not its summary", () => {
    const el = make(
      '<details><summary id="s">Advanced</summary><p id="b">Body</p></details>',
    );
    expect(hiddenInDetails(el("s"))).toBe(false);
    expect(hiddenInDetails(el("b"))).toBe(true);
  });

  it("shows the body of an open details", () => {
    const el = make(
      '<details open><summary>Advanced</summary><p id="b">Body</p></details>',
    );
    expect(hiddenInDetails(el("b"))).toBe(false);
  });

  it("hides a summary nested in a closed outer details", () => {
    const el = make(
      '<details><summary>Out</summary><details><summary id="s">In</summary></details></details>',
    );
    expect(hiddenInDetails(el("s"))).toBe(true);
  });

  it("passes text outside any details", () => {
    expect(hiddenInDetails(make('<p id="p">Text</p>')("p"))).toBe(false);
  });
});
