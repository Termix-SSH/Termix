import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CommandMarkMenu } from "../../../../../features/ssh-terminal/terminal/shell/CommandMarkMenu";
import type {
  CommandMark,
  CommandMarks,
} from "../../../../../features/ssh-terminal/terminal/shell/command-marks";
import {
  formatRunTime,
  markLabel,
} from "../../../../../features/ssh-terminal/terminal/shell/describe-command";
import { commandJumpDirection } from "../../../../../features/ssh-terminal/terminal/shell/jump-key";
import { nextMarkView } from "../../../../../features/ssh-terminal/terminal/shell/mark-view";

const copy = vi.hoisted(() => vi.fn(async () => true));
const mac = vi.hoisted(() => ({ on: false }));
vi.mock("@/lib/clipboard", () => ({ copyToClipboard: copy }));
vi.mock("@/lib/tab-jump-hotkey", () => ({ isMacPlatform: () => mac.on }));
vi.mock("@/app-api", () => ({
  useTranslation: () => ({
    t: (key: string, values?: { code?: number }) =>
      values ? `${key}:${values.code}` : key,
  }),
}));

afterEach(cleanup);

const t = (key: string) => key;
const mark = { end: {}, exit: 1, ms: 3200 } as unknown as CommandMark;

function show(menu: boolean, text = "out") {
  const marks = { text: () => text, select: vi.fn() };
  const onClose = vi.fn();
  render(
    <CommandMarkMenu
      view={{ mark, at: { x: 1, y: 2 }, menu }}
      marks={marks as unknown as CommandMarks}
      onClose={onClose}
    />,
  );
  return { marks, onClose };
}

describe("a command's mark", () => {
  it("says how it went while the pointer is on it", () => {
    show(false);
    expect(
      screen.getAllByText("terminalTools.commands.exitCode:1 | 3.2s"),
    ).not.toHaveLength(0);
  });

  it("copies or selects the output from its menu", async () => {
    const { marks } = show(true);
    fireEvent.click(screen.getByText("terminalTools.commands.copyOutput"));
    expect(copy).toHaveBeenCalledWith("out");
    cleanup();
    const again = show(true);
    fireEvent.click(screen.getByText("terminalTools.commands.selectOutput"));
    expect(again.marks.select).toHaveBeenCalledWith(mark);
    expect(again.onClose).toHaveBeenCalled();
    expect(marks.select).not.toHaveBeenCalled();
  });

  it("offers nothing to copy when nothing was printed", () => {
    show(true, "");
    const item = screen.getByText("terminalTools.commands.copyOutput");
    expect(item.closest("[role=menuitem]")?.getAttribute("aria-disabled")).toBe(
      "true",
    );
  });

  it("names a running command and one that ended without a code", () => {
    expect(markLabel(t, { ...mark, end: null })).toBe(
      "terminalTools.commands.running",
    );
    expect(markLabel(t, { ...mark, exit: null, ms: null })).toBe(
      "terminalTools.commands.ended",
    );
  });
});

it.each([
  [40, "0.0s"],
  [9_940, "9.9s"],
  [59_900, "59s"],
  [125_000, "2m 5s"],
  [3_780_000, "1h 3m"],
])("writes %i ms as %s", (ms, text) => expect(formatRunTime(ms)).toBe(text));

it("keeps an open menu while the pointer moves over marks", () => {
  const element = document.createElement("div");
  const hover = nextMarkView(null, "enter", mark, element);
  expect(hover?.menu).toBe(false);
  expect(nextMarkView(hover, "leave", mark, element)).toBeNull();
  const open = nextMarkView(hover, "click", mark, element);
  expect(open?.menu).toBe(true);
  expect(nextMarkView(open, "leave", mark, element)).toBe(open);
  expect(nextMarkView(open, "enter", mark, element)).toBe(open);
});

it("jumps with Ctrl+Shift+arrows, and Cmd+arrows on a Mac", () => {
  const press = (key: string, mods: KeyboardEventInit) =>
    commandJumpDirection(new KeyboardEvent("keydown", { key, ...mods }));
  const both = { ctrlKey: true, shiftKey: true };
  expect(press("ArrowUp", both)).toBe(-1);
  expect(press("ArrowDown", both)).toBe(1);
  expect(press("ArrowLeft", both)).toBeNull();
  expect(press("ArrowUp", {})).toBeNull();
  expect(press("ArrowUp", { ...both, altKey: true })).toBeNull();
  expect(press("ArrowUp", { metaKey: true })).toBeNull();
  mac.on = true;
  expect(press("ArrowUp", { metaKey: true })).toBe(-1);
});
