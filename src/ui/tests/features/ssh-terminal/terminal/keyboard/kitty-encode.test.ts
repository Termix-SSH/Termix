// Expected values follow the tables in the kitty keyboard protocol:
// https://sw.kovidgoyal.net/kitty/keyboard-protocol/
import { describe, expect, it } from "vitest";
import {
  ALL_KEYS,
  ALTERNATE_KEYS,
  ASSOCIATED_TEXT,
  DISAMBIGUATE,
  EVENT_TYPES,
  encodeKittyKey,
  kittyFromLegacy,
  legacyKey,
  type KeyContext,
  type KeyKind,
  type KeyLike,
} from "../../../../../features/ssh-terminal/terminal/keyboard/kitty-encode";

const key = (name: string, code: string, mods = ""): KeyLike => ({
  key: name,
  code,
  shiftKey: mods.includes("S"),
  altKey: mods.includes("A"),
  ctrlKey: mods.includes("C"),
  metaKey: mods.includes("M"),
});

const encode = (
  event: KeyLike,
  flags = DISAMBIGUATE,
  kind: KeyKind = "press",
  context?: KeyContext,
) => encodeKittyKey(event, flags, kind, context);

describe("disambiguate escape codes", () => {
  it.each([
    ["ctrl+i", key("i", "KeyI", "C"), "\x1b[105;5u"],
    ["alt+i", key("i", "KeyI", "A"), "\x1b[105;3u"],
    ["ctrl+shift+i", key("I", "KeyI", "CS"), "\x1b[105;6u"],
    ["shift+alt+i", key("I", "KeyI", "AS"), "\x1b[105;4u"],
    ["alt+ctrl+i", key("i", "KeyI", "AC"), "\x1b[105;7u"],
    ["ctrl+shift+3", key("#", "Digit3", "CS"), "\x1b[51;6u"],
    ["ctrl+shift+;", key(":", "Semicolon", "CS"), "\x1b[59;6u"],
    ["ctrl+space", key(" ", "Space", "C"), "\x1b[32;5u"],
    ["esc", key("Escape", "Escape"), "\x1b[27u"],
    ["shift+enter", key("Enter", "Enter", "S"), "\x1b[13;2u"],
    ["ctrl+enter", key("Enter", "Enter", "C"), "\x1b[13;5u"],
    ["ctrl+shift+enter", key("Enter", "Enter", "CS"), "\x1b[13;6u"],
    ["shift+tab", key("Tab", "Tab", "S"), "\x1b[9;2u"],
    ["ctrl+backspace", key("Backspace", "Backspace", "C"), "\x1b[127;5u"],
    ["ctrl+up", key("ArrowUp", "ArrowUp", "C"), "\x1b[1;5A"],
    ["shift+end", key("End", "End", "S"), "\x1b[1;2F"],
    ["ctrl+f1", key("F1", "F1", "C"), "\x1b[1;5P"],
    ["ctrl+f3", key("F3", "F3", "C"), "\x1b[13;5~"],
    ["shift+f5", key("F5", "F5", "S"), "\x1b[15;2~"],
    ["ctrl+delete", key("Delete", "Delete", "C"), "\x1b[3;5~"],
    ["super+a", key("a", "KeyA", "M"), "\x1b[97;9u"],
    ["f13", key("F13", "F13"), "\x1b[57376u"],
    ["menu", key("ContextMenu", "ContextMenu"), "\x1b[57363u"],
    ["keypad enter", key("Enter", "NumpadEnter"), "\x1b[57414u"],
    ["keypad up", key("ArrowUp", "Numpad8"), "\x1b[57419u"],
    ["ctrl+keypad 5", key("5", "Numpad5", "C"), "\x1b[57404;5u"],
  ])("%s", (_name, event, expected) => {
    expect(encode(event)).toBe(expected);
  });

  it.each([
    ["a", key("a", "KeyA")],
    ["shift+a", key("A", "KeyA", "S")],
    ["shift+space", key(" ", "Space", "S")],
    ["keypad 5", key("5", "Numpad5")],
    ["enter", key("Enter", "Enter")],
    ["tab", key("Tab", "Tab")],
    ["backspace", key("Backspace", "Backspace")],
    ["up", key("ArrowUp", "ArrowUp")],
    ["f1", key("F1", "F1")],
    ["page up", key("PageUp", "PageUp")],
    ["a modifier on its own", key("Control", "ControlLeft", "C")],
    ["caps lock", key("CapsLock", "CapsLock")],
    ["a dead key", key("Dead", "Quote")],
    ["an input method", key("Process", "KeyA")],
  ])("leaves %s to the terminal", (_name, event) => {
    expect(encode(event)).toBeNull();
  });

  it("changes nothing without flags", () => {
    expect(encode(key("Escape", "Escape"), 0)).toBeNull();
  });
});

describe("report event types", () => {
  const flags = DISAMBIGUATE | EVENT_TYPES;

  it("marks repeats and releases", () => {
    const ctrlA = key("a", "KeyA", "C");
    expect(encode(ctrlA, flags, "press")).toBe("\x1b[97;5u");
    expect(encode(ctrlA, flags, "repeat")).toBe("\x1b[97;5:2u");
    expect(encode(ctrlA, flags, "release")).toBe("\x1b[97;5:3u");
    expect(encode(key("ArrowUp", "ArrowUp"), flags, "release")).toBe(
      "\x1b[1;1:3A",
    );
    expect(encode(key("Escape", "Escape"), flags, "release")).toBe(
      "\x1b[27;1:3u",
    );
    expect(encode(key("Delete", "Delete"), flags, "release")).toBe(
      "\x1b[3;1:3~",
    );
  });

  it("sends no release for text, Enter, Tab or Backspace", () => {
    for (const event of [
      key("a", "KeyA"),
      key("Enter", "Enter"),
      key("Tab", "Tab", "C"),
      key("Backspace", "Backspace"),
    ]) {
      expect(encode(event, flags, "release")).toBeNull();
    }
  });

  it("sends releases only when asked", () => {
    expect(encode(key("a", "KeyA", "C"), DISAMBIGUATE, "release")).toBeNull();
  });
});

describe("alternate keys, all keys and associated text", () => {
  it("adds the shifted and the base layout key", () => {
    const flags = DISAMBIGUATE | ALTERNATE_KEYS;
    expect(encode(key("A", "KeyA", "CS"), flags)).toBe("\x1b[97:65;6u");
    // Ctrl+C on a Cyrillic layout.
    expect(encode(key("с", "KeyC", "C"), flags)).toBe("\x1b[1089::99;5u");
  });

  it("reports every key as an escape code", () => {
    expect(encode(key("a", "KeyA"), ALL_KEYS)).toBe("\x1b[97u");
    expect(encode(key("A", "KeyA", "S"), ALL_KEYS)).toBe("\x1b[97;2u");
    expect(encode(key("Enter", "Enter"), ALL_KEYS)).toBe("\x1b[13u");
    expect(encode(key("Shift", "ShiftLeft", "S"), ALL_KEYS)).toBe(
      "\x1b[57441;2u",
    );
    expect(encode(key("a", "KeyA"), ALL_KEYS | EVENT_TYPES, "release")).toBe(
      "\x1b[97;1:3u",
    );
  });

  it("adds the text a key types", () => {
    const flags = ALL_KEYS | ASSOCIATED_TEXT;
    expect(encode(key("A", "KeyA", "S"), flags)).toBe("\x1b[97;2;65u");
    expect(encode(key("a", "KeyA"), flags)).toBe("\x1b[97;;97u");
    expect(encode(key("a", "KeyA", "C"), flags)).toBe("\x1b[97;5u");
  });
});

describe("AltGr and Option", () => {
  const windows = { windows: true };
  const atSign = key("@", "KeyQ", "AC");

  it("leaves AltGr characters as text", () => {
    expect(encode(atSign, DISAMBIGUATE, "press", windows)).toBeNull();
    expect(
      encode(key("@", "KeyQ"), DISAMBIGUATE, "press", { altGraph: true }),
    ).toBeNull();
    expect(encode(atSign, ALL_KEYS | ASSOCIATED_TEXT, "press", windows)).toBe(
      "\x1b[64;;64u",
    );
  });

  it("keeps a real Ctrl+Alt shortcut on Windows", () => {
    expect(encode(key("a", "KeyA", "AC"), DISAMBIGUATE, "press", windows)).toBe(
      "\x1b[97;7u",
    );
  });

  it("reads Option as Meta only when the setting says so", () => {
    const option = key("å", "KeyA", "A");
    expect(encode(option, DISAMBIGUATE, "press", { mac: true })).toBeNull();
    expect(
      encode(option, DISAMBIGUATE, "press", {
        mac: true,
        macOptionIsMeta: true,
      }),
    ).toBe("\x1b[97;3u");
  });
});

describe("on-screen keys", () => {
  it.each([
    ["\x1b", "\x1b[27u"],
    ["\x03", "\x1b[99;5u"],
    ["\x1bb", "\x1b[98;3u"],
    ["\x1bB", "\x1b[98;4u"],
    ["\x1b\x03", "\x1b[99;7u"],
    ["\x1b\r", "\x1b[13;3u"],
    ["\x1b\x1b", "\x1b[27;3u"],
    ["\x1b[Z", "\x1b[9;2u"],
    ["\x1b\x1b[A", "\x1b[1;3A"],
    ["\x1b\x1b[5~", "\x1b[5;3~"],
    ["\x00", "\x1b[32;5u"],
    ["\x1c", "\x1b[92;5u"],
  ])("sends %j the protocol's way", (legacy, expected) => {
    expect(kittyFromLegacy(legacy, DISAMBIGUATE)).toBe(expected);
  });

  it("keeps the rest as it was", () => {
    for (const data of ["\t", "\r", "\x7f", "\x1b[A", "\x1bOH", "|", "ls"]) {
      expect(kittyFromLegacy(data, DISAMBIGUATE)).toBe(data);
    }
    expect(kittyFromLegacy("\x1b", 0)).toBe("\x1b");
    expect(kittyFromLegacy("\r", ALL_KEYS)).toBe("\x1b[13u");
  });
});

describe("the legacy form of a key", () => {
  it.each([
    [key("c", "KeyC", "C"), "\x03"],
    [key("x", "KeyX", "A"), "\x1bx"],
    [key("Enter", "Enter", "S"), "\r"],
    [key("Tab", "Tab", "S"), "\x1b[Z"],
    [key("Backspace", "Backspace", "C"), "\b"],
    [key("Escape", "Escape"), "\x1b"],
    [key("ArrowUp", "ArrowUp", "C"), "\x1b[A"],
    [key("[", "BracketLeft", "C"), "\x1b"],
    [key("a", "KeyA"), "a"],
    [key("F5", "F5"), ""],
  ])("%o", (event, expected) => {
    expect(legacyKey(event)).toBe(expected);
  });
});
