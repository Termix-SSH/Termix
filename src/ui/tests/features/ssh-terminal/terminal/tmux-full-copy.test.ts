import { describe, expect, it } from "vitest";
import {
  isWholeAltScreenSelected,
  textForCopy,
} from "../../../../features/ssh-terminal/terminal/tmux-full-copy";

const all = { start: { x: 0, y: 0 }, end: { x: 80, y: 23 } };

describe("tmux full copy (#131)", () => {
  it("spots a select all of the alternate screen", () => {
    expect(isWholeAltScreenSelected("alternate", all, 24)).toBe(true);
    expect(isWholeAltScreenSelected("normal", all, 24)).toBe(false);
    expect(
      isWholeAltScreenSelected(
        "alternate",
        { start: { x: 3, y: 0 }, end: { x: 80, y: 23 } },
        24,
      ),
    ).toBe(false);
    expect(
      isWholeAltScreenSelected(
        "alternate",
        { start: { x: 0, y: 0 }, end: { x: 80, y: 10 } },
        24,
      ),
    ).toBe(false);
    expect(isWholeAltScreenSelected("alternate", undefined, 24)).toBe(false);
  });

  it("copies the history only while the selection is unchanged", () => {
    const full = { selection: "screen", text: "old\nscreen" };
    expect(textForCopy(full, "screen")).toBe("old\nscreen");
    expect(textForCopy(full, "other")).toBe("other");
    expect(textForCopy(null, "screen")).toBe("screen");
    expect(textForCopy(full, "")).toBe("");
  });
});
