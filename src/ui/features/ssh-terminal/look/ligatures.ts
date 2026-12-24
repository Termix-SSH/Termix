/**
 * Programming ligatures. xterm draws each cell on its own, so the character
 * pairs that fonts join are drawn as one piece; the font decides the shape.
 * The official addon reads the font files instead, which needs local font
 * access that browsers don't give.
 *
 * The list is xterm's ligatures addon fallback, MIT License,
 * Copyright (c) 2018 The xterm.js authors, after Iosevka's calt set.
 */
import type { Terminal } from "@xterm/xterm";

const LIGATURES = [
  "<--",
  "<---",
  "<<-",
  "<-",
  "->",
  "->>",
  "-->",
  "--->",
  "<==",
  "<===",
  "<<=",
  "<=",
  "=>",
  "=>>",
  "==>",
  "===>",
  ">=",
  ">>=",
  "<->",
  "<-->",
  "<--->",
  "<---->",
  "<=>",
  "<==>",
  "<===>",
  "<====>",
  "::",
  ":::",
  "<~~",
  "</",
  "</>",
  "/>",
  "~~>",
  "==",
  "!=",
  "/=",
  "~=",
  "<>",
  "===",
  "!==",
  "!===",
  "<:",
  ":=",
  "*=",
  "*+",
  "<*",
  "<*>",
  "*>",
  "<|",
  "<|>",
  "|>",
  "+*",
  "=*",
  "=:",
  ":>",
  "/*",
  "*/",
  "+++",
  "<!--",
  "<!---",
].sort((a, b) => b.length - a.length);

const PATTERN = new RegExp(
  LIGATURES.map((text) => text.replace(/[*+?^${}()|[\]\\]/g, "\\$&")).join("|"),
  "g",
);

/** Lets the DOM renderer's text use the font's ligatures. */
const CLASS = "termix-ligatures";

export function ligatureRanges(text: string): [number, number][] {
  const ranges: [number, number][] = [];
  for (const match of text.matchAll(PATTERN)) {
    ranges.push([match.index, match.index + match[0].length]);
  }
  return ranges;
}

const joiners = new WeakMap<Terminal, number>();

/** Turns ligatures on or off for an open terminal. */
export function setLigatures(term: Terminal, on: boolean): void {
  const joiner = joiners.get(term);
  if (on === (joiner !== undefined) || !term.element) return;
  term.element.classList.toggle(CLASS, on);
  if (on) {
    joiners.set(term, term.registerCharacterJoiner(ligatureRanges));
    return;
  }
  term.deregisterCharacterJoiner(joiner!);
  joiners.delete(term);
  term.refresh(0, term.rows - 1);
}
