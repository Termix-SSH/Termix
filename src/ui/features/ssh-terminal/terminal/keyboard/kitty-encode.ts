/**
 * Keys in the kitty keyboard protocol
 * (https://sw.kovidgoyal.net/kitty/keyboard-protocol/).
 *
 * The key tables follow the encoder in xterm.js 6.1,
 * MIT License, Copyright (c) 2025 The xterm.js authors.
 */

/** The protocol's progressive enhancement flags. */
export const DISAMBIGUATE = 1;
export const EVENT_TYPES = 2;
export const ALTERNATE_KEYS = 4;
export const ALL_KEYS = 8;
export const ASSOCIATED_TEXT = 16;
export const SUPPORTED_FLAGS = 31;

export type KeyKind = "press" | "repeat" | "release";

export interface KeyLike {
  key: string;
  code: string;
  shiftKey: boolean;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
}

export interface KeyContext {
  mac?: boolean;
  macOptionIsMeta?: boolean;
  windows?: boolean;
  /** The browser says AltGr is down. */
  altGraph?: boolean;
}

const range = (
  prefix: string,
  from: number,
  to: number,
  first: number,
): Array<[string, number]> =>
  Array.from({ length: to - from + 1 }, (_unused, i) => [
    `${prefix}${from + i}`,
    first + i,
  ]);

const FUNCTIONAL = new Map<string, number>([
  ["Escape", 27],
  ["Enter", 13],
  ["Tab", 9],
  ["Backspace", 127],
  ["CapsLock", 57358],
  ["ScrollLock", 57359],
  ["NumLock", 57360],
  ["PrintScreen", 57361],
  ["Pause", 57362],
  ["ContextMenu", 57363],
  ...range("F", 13, 25, 57376),
  ["MediaPlayPause", 57430],
  ["MediaStop", 57432],
  ["MediaTrackNext", 57435],
  ["MediaTrackPrevious", 57436],
  ["AudioVolumeDown", 57438],
  ["AudioVolumeUp", 57439],
  ["AudioVolumeMute", 57440],
]);

const MODIFIERS = new Map<string, number>([
  ["ShiftLeft", 57441],
  ["ControlLeft", 57442],
  ["AltLeft", 57443],
  ["MetaLeft", 57444],
  ["ShiftRight", 57447],
  ["ControlRight", 57448],
  ["AltRight", 57449],
  ["MetaRight", 57450],
]);

const MODIFIER_NAMES = new Set(["Shift", "Control", "Alt", "Meta", "AltGraph"]);
const LOCK_NAMES = new Set(["CapsLock", "NumLock", "ScrollLock"]);

const NUMPAD_TEXT = new Map<string, number>([
  ...range("Numpad", 0, 9, 57399),
  ["NumpadDecimal", 57409],
  ["NumpadDivide", 57410],
  ["NumpadMultiply", 57411],
  ["NumpadSubtract", 57412],
  ["NumpadAdd", 57413],
  ["NumpadEnter", 57414],
  ["NumpadEqual", 57415],
  ["NumpadComma", 57416],
]);

/** Keypad keys with NumLock off. */
const NUMPAD_KEYS = new Map<string, number>([
  ["Enter", 57414],
  ["ArrowLeft", 57417],
  ["ArrowRight", 57418],
  ["ArrowUp", 57419],
  ["ArrowDown", 57420],
  ["PageUp", 57421],
  ["PageDown", 57422],
  ["Home", 57423],
  ["End", 57424],
  ["Insert", 57425],
  ["Delete", 57426],
  ["Clear", 57427],
]);

/** Keys sent as CSI 1;mods letter. */
const LETTER_KEYS = new Map<string, string>([
  ["ArrowUp", "A"],
  ["ArrowDown", "B"],
  ["ArrowRight", "C"],
  ["ArrowLeft", "D"],
  ["Home", "H"],
  ["End", "F"],
  ["F1", "P"],
  ["F2", "Q"],
  ["F4", "S"],
]);

/** Keys sent as CSI number;mods ~ */
const TILDE_KEYS = new Map<string, number>([
  ["Insert", 2],
  ["Delete", 3],
  ["PageUp", 5],
  ["PageDown", 6],
  ["F3", 13],
  ["F5", 15],
  ["F6", 17],
  ["F7", 18],
  ["F8", 19],
  ["F9", 20],
  ["F10", 21],
  ["F11", 23],
  ["F12", 24],
]);

/** What a physical key types on the US layout, plain and shifted. */
const US_KEYS = new Map<string, [string, string]>([
  ...Array.from(
    "abcdefghijklmnopqrstuvwxyz",
    (c): [string, [string, string]] => [
      `Key${c.toUpperCase()}`,
      [c, c.toUpperCase()],
    ],
  ),
  ...Array.from("0123456789", (c, i): [string, [string, string]] => [
    `Digit${c}`,
    [c, ")!@#$%^&*("[i]],
  ]),
  ["Backquote", ["`", "~"]],
  ["Minus", ["-", "_"]],
  ["Equal", ["=", "+"]],
  ["BracketLeft", ["[", "{"]],
  ["BracketRight", ["]", "}"]],
  ["Backslash", ["\\", "|"]],
  ["Semicolon", [";", ":"]],
  ["Quote", ["'", '"']],
  ["Comma", [",", "<"]],
  ["Period", [".", ">"]],
  ["Slash", ["/", "?"]],
  ["Space", [" ", " "]],
]);

const isText = (key: string) => [...key].length === 1;

/** AltGr, or Option on a Mac typing a character. */
export function isThirdLevel(ev: KeyLike, context: KeyContext): boolean {
  if (!isText(ev.key) || ev.metaKey) return false;
  if (context.altGraph) return true;
  if (context.mac) {
    return ev.altKey && !ev.ctrlKey && !context.macOptionIsMeta;
  }
  if (context.windows && ev.ctrlKey && ev.altKey) {
    // AltGr arrives as Ctrl+Alt and types another character than the key has.
    const plain = US_KEYS.get(ev.code)?.[0];
    return !/^[a-z]$/i.test(ev.key) && ev.key !== plain;
  }
  return false;
}

/** The character the key has without shift, on the layout in use. */
function textCode(ev: KeyLike, context: KeyContext): number {
  const us = US_KEYS.get(ev.code);
  // With Option as Meta a Mac still reports the composed character.
  if (context.mac && context.macOptionIsMeta && ev.altKey && us) {
    return us[0].codePointAt(0)!;
  }
  if (/\p{L}/u.test(ev.key)) return ev.key.toLowerCase().codePointAt(0)!;
  if (ev.shiftKey && us && us[1] === ev.key) return us[0].codePointAt(0)!;
  return ev.key.codePointAt(0)!;
}

const codePoint = (text: string) => text.codePointAt(0) ?? 0;

/** One key event with what the protocol makes of it. */
interface KeyEvent {
  ev: KeyLike;
  flags: number;
  context: KeyContext;
  kind: KeyKind;
  /** Every key was asked for. */
  all: boolean;
  text: boolean;
  numpad: boolean;
  ctrl: boolean;
  alt: boolean;
  mods: number;
  /** ":2" for a repeat, ":3" for a release, when events were asked for. */
  suffix: string;
}

function eventSuffix(flags: number, kind: KeyKind): string {
  if (!(flags & EVENT_TYPES) || kind === "press") return "";
  return kind === "repeat" ? ":2" : ":3";
}

function describeKey(
  ev: KeyLike,
  flags: number,
  kind: KeyKind,
  context: KeyContext,
): KeyEvent {
  const third = isThirdLevel(ev, context);
  const ctrl = ev.ctrlKey && !third;
  const alt = ev.altKey && !third;
  return {
    ev,
    flags,
    context,
    kind,
    all: (flags & ALL_KEYS) !== 0,
    text: isText(ev.key),
    numpad: ev.code.startsWith("Numpad"),
    ctrl,
    alt,
    mods:
      1 +
      (ev.shiftKey ? 1 : 0) +
      (alt ? 2 : 0) +
      (ctrl ? 4 : 0) +
      (ev.metaKey ? 8 : 0),
    suffix: eventSuffix(flags, kind),
  };
}

/** Keys that stay as they were until a program asks for every key. */
function staysLegacy(key: KeyEvent): boolean {
  if (key.all) return false;
  const { ev, text, ctrl, alt, numpad } = key;
  if (isThirdLevel(ev, key.context)) return true;
  if (MODIFIER_NAMES.has(ev.key) || LOCK_NAMES.has(ev.key)) return true;
  // Text stays text: only Ctrl, Alt and Super make it a key.
  if (text) return !ctrl && !alt && !ev.metaKey;
  // So `reset` can still be typed after a program that crashed.
  return (
    !numpad &&
    ["Enter", "Tab", "Backspace"].includes(ev.key) &&
    (key.kind === "release" || key.mods === 1)
  );
}

/** Arrows, Home and End, F1 to F12 and the like keep their old form. */
function encodeOldKey({ ev, numpad, mods, suffix }: KeyEvent): {
  sequence: string | null;
} | null {
  if (numpad) return null;
  const letter = LETTER_KEYS.get(ev.key);
  const tilde = TILDE_KEYS.get(ev.key);
  if (letter === undefined && tilde === undefined) return null;
  if (mods === 1 && !suffix) return { sequence: null };
  return {
    sequence:
      letter !== undefined
        ? `\x1b[1;${mods}${suffix}${letter}`
        : `\x1b[${tilde};${mods}${suffix}~`,
  };
}

/** The number of a key that types nothing, or of any key on the keypad. */
function functionalCode({ ev, numpad, text }: KeyEvent): number | undefined {
  if (MODIFIER_NAMES.has(ev.key)) return MODIFIERS.get(ev.code);
  if (numpad) {
    return text ? NUMPAD_TEXT.get(ev.code) : NUMPAD_KEYS.get(ev.key);
  }
  return FUNCTIONAL.get(ev.key);
}

/** A text key's number, with its shifted and US layout forms when asked. */
function textKeyField({ ev, flags, context }: KeyEvent): string {
  const code = textCode(ev, context);
  if (!(flags & ALTERNATE_KEYS)) return String(code);
  const typed = codePoint(ev.key);
  const shifted = ev.shiftKey && typed !== code ? String(typed) : "";
  const us = US_KEYS.get(ev.code)?.[0];
  const layout = us && codePoint(us) !== code ? `:${codePoint(us)}` : "";
  return shifted || layout ? `${code}:${shifted}${layout}` : String(code);
}

/** The character typed, when the program asked to get it with the key. */
function typedField(key: KeyEvent): string | null {
  const { ev, context } = key;
  if (!key.all || !(key.flags & ASSOCIATED_TEXT) || !key.text) return null;
  if (key.kind === "release" || key.ctrl || ev.metaKey) return null;
  const composes = context.mac && !context.macOptionIsMeta;
  return key.alt && !composes ? null : String(codePoint(ev.key));
}

/**
 * The bytes for one key event under the given flags. Null when there is
 * nothing to change: a press is then left to xterm's usual encoding, and a
 * release is not sent.
 */
export function encodeKittyKey(
  ev: KeyLike,
  flags: number,
  kind: KeyKind = "press",
  context: KeyContext = {},
): string | null {
  if (!flags) return null;
  if (kind === "release" && !(flags & EVENT_TYPES)) return null;
  if (["Dead", "Process", "Unidentified", "Compose"].includes(ev.key)) {
    return null;
  }
  const key = describeKey(ev, flags, kind, context);
  if (staysLegacy(key)) return null;
  const old = encodeOldKey(key);
  if (old) return old.sequence;

  const functional = functionalCode(key);
  const plainText = key.text && !key.numpad;
  if (functional === undefined && !plainText) return null;
  const code = functional === undefined ? textKeyField(key) : `${functional}`;

  const mods = key.mods > 1 || key.suffix ? `${key.mods}${key.suffix}` : "";
  const typed = typedField(key);
  if (typed !== null) return `\x1b[${code};${mods};${typed}u`;
  return mods ? `\x1b[${code};${mods}u` : `\x1b[${code}u`;
}

const CONTROL_PUNCTUATION: Record<string, string> = {
  "[": "\x1b",
  "\\": "\x1c",
  "]": "\x1d",
  "/": "\x1f",
  " ": "\0",
};

/**
 * What the key would have sent without the protocol, for the command history
 * and for other terminals that get the same typing.
 */
export function legacyKey(ev: KeyLike): string {
  const prefix = ev.altKey ? "\x1b" : "";
  if (ev.key === "Enter") return `${prefix}\r`;
  if (ev.key === "Tab") return ev.shiftKey ? "\x1b[Z" : `${prefix}\t`;
  if (ev.key === "Backspace") return `${prefix}${ev.ctrlKey ? "\b" : "\x7f"}`;
  if (ev.key === "Escape") return `${prefix}\x1b`;
  const letter = LETTER_KEYS.get(ev.key);
  if (letter) return `\x1b[${letter}`;
  if (!isText(ev.key) || ev.metaKey) return "";
  if (!ev.ctrlKey) return prefix + ev.key;
  const lower = ev.key.toLowerCase();
  if (/^[a-z]$/.test(lower)) {
    return prefix + String.fromCharCode(lower.charCodeAt(0) - 96);
  }
  const control = CONTROL_PUNCTUATION[lower];
  return control === undefined ? "" : prefix + control;
}

const CONTROL_KEYS: Record<number, number> = {
  0: 32,
  28: 92,
  29: 93,
  30: 94,
  31: 47,
};

/**
 * Turns the bytes of an on-screen key (Esc, Ctrl and Alt combinations) into
 * the protocol's form. Anything else is returned as it was.
 */
export function kittyFromLegacy(data: string, flags: number): string {
  if (!(flags & (DISAMBIGUATE | ALL_KEYS))) return data;
  if (data === "\x1b") return "\x1b[27u";
  if (data === "\x1b[Z") return "\x1b[9;2u";
  const alt = data.length > 1 && data.startsWith("\x1b");
  const rest = alt ? data.slice(1) : data;
  if (alt) {
    // Alt with an arrow, Home, End or a ~ key.
    const arrow = /^\x1b[[O]([ABCDHF])$/.exec(rest);
    if (arrow) return `\x1b[1;3${arrow[1]}`;
    const tilde = /^\x1b\[(\d+)~$/.exec(rest);
    if (tilde) return `\x1b[${tilde[1]};3~`;
  }
  if (rest.length !== 1) return data;
  const byte = rest.charCodeAt(0);
  const bits = alt ? 2 : 0;
  const send = (code: number, extra = 0) => {
    const mods = 1 + bits + extra;
    return mods > 1 ? `\x1b[${code};${mods}u` : `\x1b[${code}u`;
  };
  if (byte === 9 || byte === 13 || byte === 127) {
    return alt || flags & ALL_KEYS ? send(byte) : data;
  }
  if (byte === 27) return send(27);
  if (byte < 27 && byte > 0) return send(96 + byte, 4);
  if (CONTROL_KEYS[byte] !== undefined) return send(CONTROL_KEYS[byte], 4);
  if (!alt) return data;
  const lower = rest.toLowerCase();
  return send(lower.codePointAt(0)!, lower !== rest ? 1 : 0);
}
