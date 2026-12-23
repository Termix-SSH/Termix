import { Terminal } from "@xterm/xterm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { KittyKeyboard } from "../../../../../features/ssh-terminal/terminal/keyboard/kitty-keyboard";

let terminal: Terminal;
let keyboard: KittyKeyboard;
let enabled: boolean;
const reply = vi.fn();
const send = vi.fn();

const write = (data: string) =>
  new Promise<void>((resolve) => terminal.write(data, resolve));

const press = (init: KeyboardEventInit, type = "keydown") =>
  new KeyboardEvent(type, { cancelable: true, ...init });

beforeEach(() => {
  enabled = true;
  reply.mockReset();
  send.mockReset();
  terminal = new Terminal({ cols: 80, rows: 5 });
  keyboard = new KittyKeyboard(terminal, {
    enabled: () => enabled,
    reply,
    send,
    macOptionIsMeta: () => false,
  });
});

afterEach(() => {
  keyboard.dispose();
  terminal.dispose();
});

describe("what a program asks for", () => {
  it("answers the query with the flags in force", async () => {
    await write("\x1b[?u");
    expect(reply).toHaveBeenLastCalledWith("\x1b[?0u");
    await write("\x1b[>5u\x1b[?u");
    expect(reply).toHaveBeenLastCalledWith("\x1b[?5u");
  });

  it("pushes, pops and sets", async () => {
    await write("\x1b[>1u\x1b[>15u");
    expect(keyboard.flags()).toBe(15);
    await write("\x1b[<u");
    expect(keyboard.flags()).toBe(1);
    await write("\x1b[=8;2u");
    expect(keyboard.flags()).toBe(9);
    await write("\x1b[=1;3u");
    expect(keyboard.flags()).toBe(8);
    await write("\x1b[=2u");
    expect(keyboard.flags()).toBe(2);
    await write("\x1b[<99u");
    expect(keyboard.flags()).toBe(0);
  });

  it("keeps a bounded stack", async () => {
    await write("\x1b[>1u".repeat(100));
    await write("\x1b[<16u");
    expect(keyboard.flags()).toBe(1);
    await write("\x1b[<u");
    expect(keyboard.flags()).toBe(0);
  });

  it("keeps the two screens apart", async () => {
    await write("\x1b[>1u\x1b[?1049h");
    expect(keyboard.flags()).toBe(0);
    await write("\x1b[>8u");
    expect(keyboard.flags()).toBe(8);
    await write("\x1b[?1049l");
    expect(keyboard.flags()).toBe(1);
  });

  it.each([
    ["a full reset", "\x1bc"],
    ["a soft reset", "\x1b[!p"],
    ["the end of a command", "\x1b]133;D;1\x07"],
    ["the end of a command in VS Code's marks", "\x1b]633;D\x07"],
  ])("forgets after %s", async (_name, sequence) => {
    await write("\x1b[>1u");
    await write(sequence);
    expect(keyboard.flags()).toBe(0);
  });

  it("keeps the flags across a prompt mark", async () => {
    await write("\x1b[>1u\x1b]133;A\x07");
    expect(keyboard.flags()).toBe(1);
  });

  it("says nothing when the host turned it off", async () => {
    enabled = false;
    await write("\x1b[>1u\x1b[?u");
    expect(reply).not.toHaveBeenCalled();
    expect(keyboard.flags()).toBe(0);
  });

  it("rebuilds from replayed output without answering it", async () => {
    keyboard.writeReplay(() => terminal.write("\x1b[?u\x1b[>1u"));
    await write("");
    expect(reply).not.toHaveBeenCalled();
    expect(keyboard.flags()).toBe(1);
    await write("\x1b[?u");
    expect(reply).toHaveBeenCalledWith("\x1b[?1u");
  });
});

describe("keys", () => {
  it("are left to xterm until a program asks", () => {
    expect(keyboard.handleKeyDown(press({ key: "Escape" }))).toBe(false);
    expect(send).not.toHaveBeenCalled();
  });

  it("are sent encoded, with their legacy form beside them", async () => {
    await write("\x1b[>1u");
    const event = press({ key: "c", code: "KeyC", ctrlKey: true });
    expect(keyboard.handleKeyDown(event)).toBe(true);
    expect(event.defaultPrevented).toBe(true);
    expect(send).toHaveBeenCalledWith("\x1b[99;5u", "\x03");
  });

  it("leave Termix shortcuts alone", async () => {
    await write("\x1b[>8u");
    for (const [key, code] of [
      ["E", "KeyE"],
      ["F", "KeyF"],
      ["}", "BracketRight"],
      ["|", "Backslash"],
    ]) {
      expect(
        keyboard.handleKeyDown(
          press({ key, code, ctrlKey: true, shiftKey: true }),
        ),
      ).toBe(false);
    }
    expect(send).not.toHaveBeenCalled();
  });

  it("leave composition and Super to the browser", async () => {
    await write("\x1b[>1u");
    for (const init of [
      { key: "a", code: "KeyA", isComposing: true },
      { key: "w", code: "KeyW", metaKey: true },
      { key: "Dead", code: "Quote" },
    ]) {
      expect(keyboard.handleKeyDown(press(init))).toBe(false);
    }
    expect(send).not.toHaveBeenCalled();
  });

  it("report the release of keys the program got", async () => {
    await write("\x1b[>3u");
    const up = { key: "ArrowUp", code: "ArrowUp" };
    // xterm sends the press itself; the release still belongs to it.
    expect(keyboard.handleKeyDown(press(up))).toBe(false);
    keyboard.handleKeyUp(press(up, "keyup"));
    expect(send).toHaveBeenCalledWith("\x1b[1;1:3A", null);
    send.mockReset();
    keyboard.handleKeyUp(press(up, "keyup"));
    keyboard.handleKeyUp(press({ key: "q", code: "KeyQ" }, "keyup"));
    expect(send).not.toHaveBeenCalled();
  });
});
