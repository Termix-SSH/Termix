import { describe, expect, it } from "vitest";
import {
  createCommandPaletteShortcutMatcher,
  getAltDigitShortcut,
  isCloseTabKey,
  isShiftKey,
} from "../../lib/app-keyboard-shortcuts";

describe("app keyboard shortcuts", () => {
  it.each(["ShiftLeft", "ShiftRight"])(
    "accepts %s for double Shift",
    (code) => {
      expect(isShiftKey({ key: "Shift", code })).toBe(true);
    },
  );

  it("does not classify other keys as Shift", () => {
    expect(isShiftKey({ key: "w", code: "KeyW" })).toBe(false);
  });

  it("recognizes Alt+digit shortcuts by their logical key", () => {
    expect(getAltDigitShortcut({ key: "7", code: "Digit7" })).toBe(7);
  });

  it.each([
    ["&", "Digit1", 1],
    ["ç", "Digit9", 9],
    ["ě", "Digit2", 2],
  ])("reads %s on %s as the tab number", (key, code, digit) => {
    expect(getAltDigitShortcut({ key, code })).toBe(digit);
  });

  it("does not swallow layout characters produced by Alt+digit", () => {
    expect(getAltDigitShortcut({ key: "|", code: "Digit7" })).toBeNull();
  });

  it("knows Ctrl+W alone as the close tab key", () => {
    const ctrlW = {
      key: "w",
      code: "KeyW",
      ctrlKey: true,
      altKey: false,
      shiftKey: false,
      metaKey: false,
    };
    expect(isCloseTabKey(ctrlW)).toBe(true);
    expect(isCloseTabKey({ ...ctrlW, key: "W" })).toBe(true);
    expect(isCloseTabKey({ ...ctrlW, shiftKey: true })).toBe(false);
    expect(isCloseTabKey({ ...ctrlW, altKey: true })).toBe(false);
    expect(isCloseTabKey({ ...ctrlW, key: "q" })).toBe(false);
  });

  it("takes Ctrl+W by its letter, or by its place without Latin letters", () => {
    const ctrl = {
      ctrlKey: true,
      altKey: false,
      shiftKey: false,
      metaKey: false,
    };
    // Dvorak types W on the comma key, Russian types no W at all.
    expect(isCloseTabKey({ ...ctrl, key: "w", code: "Comma" })).toBe(true);
    expect(isCloseTabKey({ ...ctrl, key: "ц", code: "KeyW" })).toBe(true);
    expect(isCloseTabKey({ ...ctrl, key: "z", code: "KeyW" })).toBe(false);
  });
});

describe("command palette shortcut matching", () => {
  const shift = () =>
    new KeyboardEvent("keydown", {
      key: "Shift",
      code: "ShiftLeft",
      shiftKey: true,
    });
  it("requires a fresh pair after each double Shift", () => {
    const { matches } = createCommandPaletteShortcutMatcher();
    expect(matches(shift(), 1000)).toBe(false);
    expect(matches(shift(), 1100)).toBe(true);
    expect(matches(shift(), 1200)).toBe(false);
    expect(matches(shift(), 1300)).toBe(true);
  });
  it("does not combine slow presses", () => {
    const { matches } = createCommandPaletteShortcutMatcher();
    expect(matches(shift(), 1000)).toBe(false);
    expect(matches(shift(), 1300)).toBe(false);
    expect(matches(shift(), 1400)).toBe(true);
  });
  it.each([
    { key: "A", code: "KeyA", shiftKey: true },
    { key: "Shift", code: "ShiftLeft", ctrlKey: true },
    { key: "Shift", code: "ShiftLeft", metaKey: true },
    { key: "Shift", code: "ShiftLeft", altKey: true },
    { key: "Shift", code: "ShiftLeft", isComposing: true },
    { key: "Process", keyCode: 229 },
    { key: "Shift", code: "ShiftLeft", repeat: true },
  ])("breaks the sequence on %j", (init) => {
    const { matches } = createCommandPaletteShortcutMatcher();
    matches(shift(), 1000);
    expect(matches(new KeyboardEvent("keydown", init), 1050)).toBe(false);
    expect(matches(shift(), 1100)).toBe(false);
  });
  it("resets on lost focus or composition start", () => {
    const { matches, reset } = createCommandPaletteShortcutMatcher();
    matches(shift(), 1000);
    reset();
    expect(matches(shift(), 1100)).toBe(false);
  });
  it("respects consumed key events", () => {
    const { matches } = createCommandPaletteShortcutMatcher();
    matches(shift(), 1000);
    const event = new KeyboardEvent("keydown", {
      key: "Shift",
      cancelable: true,
    });
    event.preventDefault();
    expect(matches(event, 1050)).toBe(false);
    expect(matches(shift(), 1100)).toBe(false);
  });
  it.each([{ ctrlKey: true }, { metaKey: true }])(
    "keeps the explicit shortcut: %j",
    (modifier) => {
      const { matches } = createCommandPaletteShortcutMatcher();
      expect(
        matches(new KeyboardEvent("keydown", { code: "KeyK", ...modifier })),
      ).toBe(true);
      expect(
        matches(
          new KeyboardEvent("keydown", {
            code: "KeyK",
            ...modifier,
            isComposing: true,
          }),
        ),
      ).toBe(false);
    },
  );
  it.each([
    [{ key: "k", code: "KeyV" }, true],
    [{ key: "л", code: "KeyK" }, true],
    [{ key: "t", code: "KeyK" }, false],
  ])("reads Ctrl+K on other layouts: %j", (typed, expected) => {
    const { matches } = createCommandPaletteShortcutMatcher();
    const event = new KeyboardEvent("keydown", { ...typed, ctrlKey: true });
    expect(matches(event)).toBe(expected);
  });
  it("leaves Ctrl+K to a focused terminal", () => {
    const { matches } = createCommandPaletteShortcutMatcher();
    const term = document.createElement("div");
    term.className = "xterm";
    const input = document.createElement("textarea");
    term.appendChild(input);
    document.body.appendChild(term);
    const event = new KeyboardEvent("keydown", {
      code: "KeyK",
      ctrlKey: true,
      bubbles: true,
    });
    let seen: boolean | null = null;
    input.addEventListener("keydown", (e) => {
      seen = matches(e as KeyboardEvent);
    });
    input.dispatchEvent(event);
    expect(seen).toBe(false);
    term.remove();
  });
});
