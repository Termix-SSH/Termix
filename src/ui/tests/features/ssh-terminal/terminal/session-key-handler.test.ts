import { afterEach, describe, expect, it, vi } from "vitest";
import { fixture } from "./session-fixture";
import { createKeyHandler } from "../../../../features/ssh-terminal/terminal/session/key-handler";
import { globalShortcutHandler } from "@/lib/global-shortcut-handler";
import type { CustomKeybinding } from "@/types/keybindings";

const mac = vi.hoisted(() => ({ on: false }));
const runAction = vi.hoisted(() => vi.fn(() => true));

vi.mock("@/lib/tab-jump-hotkey", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/tab-jump-hotkey")>();
  return { ...real, isMacPlatform: () => mac.on };
});
vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app-api")>()),
  runKeybindingAction: runAction,
}));

function key(
  k: string,
  code: string,
  mods: Partial<
    Pick<KeyboardEvent, "ctrlKey" | "altKey" | "shiftKey" | "metaKey">
  > = {},
  type = "keydown",
) {
  return new KeyboardEvent(type, { key: k, code, cancelable: true, ...mods });
}

function binding(
  action: CustomKeybinding["action"],
  combo: Partial<CustomKeybinding["combo"]> = {},
): CustomKeybinding {
  return {
    id: "b",
    combo: {
      key: "j",
      ctrl: true,
      alt: true,
      shift: false,
      meta: false,
      ...combo,
    } as CustomKeybinding["combo"],
    action,
    enabled: true,
    createdAt: "",
    updatedAt: "",
  };
}

function setUp() {
  const f = fixture();
  const s = f.session;
  const input = vi.spyOn(s, "sendUserInput").mockImplementation(() => {});
  const handler = createKeyHandler(s);
  return { ...f, s, input, handler };
}

afterEach(() => {
  mac.on = false;
  globalShortcutHandler.current = null;
  runAction.mockClear();
  vi.unstubAllGlobals();
});

describe("terminal key handler", () => {
  it("lets key ups and keys with no terminal through", () => {
    const { s, handler } = setUp();
    expect(handler(key("a", "KeyA", {}, "keyup"))).toBe(true);
    s.term = null;
    expect(handler(key("a", "KeyA"))).toBe(true);
  });

  it("runs a terminal keybinding and takes the key", () => {
    const { s, input, handler } = setUp();
    s.customKeybindings = [
      binding({ type: "sendText", text: "ls", appendEnter: true } as never),
    ];
    globalShortcutHandler.current = vi.fn();
    const e = key("j", "KeyJ", { ctrlKey: true, altKey: true });
    expect(handler(e)).toBe(false);
    expect(e.defaultPrevented).toBe(true);
    expect(input).toHaveBeenCalledWith("ls\r");
  });

  it("runs an app keybinding through core with the host", () => {
    const { s, handler } = setUp();
    s.customKeybindings = [binding({ type: "openFileManager" } as never)];
    globalShortcutHandler.current = vi.fn();
    expect(handler(key("j", "KeyJ", { ctrlKey: true, altKey: true }))).toBe(
      false,
    );
    expect(runAction).toHaveBeenCalledWith(
      { type: "openFileManager" },
      expect.objectContaining({
        host: expect.objectContaining({ ip: "localhost" }),
      }),
    );
  });

  it("leaves another view's binding to the shell when there is no handler", () => {
    const { s, handler } = setUp();
    s.customKeybindings = [binding({ type: "openFileManager" } as never)];
    const e = key("j", "KeyJ", { ctrlKey: true, altKey: true });
    expect(handler(e)).toBe(false);
    expect(e.defaultPrevented).toBe(false);
    expect(runAction).not.toHaveBeenCalled();
  });

  it("opens and closes search", () => {
    const { s, handler } = setUp();
    const open = vi.spyOn(s.search, "open").mockImplementation(() => {});
    const close = vi.spyOn(s.search, "close").mockImplementation(() => {});
    expect(handler(key("f", "KeyF", { ctrlKey: true }))).toBe(false);
    expect(open).toHaveBeenCalled();
    s.set({ showSearch: true });
    expect(handler(key("Escape", "Escape"))).toBe(false);
    expect(close).toHaveBeenCalled();
  });

  it("sends Android hardware keys as sequences", () => {
    vi.stubGlobal("navigator", { userAgent: "Mozilla Android 14" });
    const { input, handler } = setUp();
    expect(handler(key("ArrowUp", "ArrowUp"))).toBe(false);
    expect(input).toHaveBeenCalledWith(expect.stringContaining("\x1b"));
  });

  it("toggles the dock with Ctrl+Shift+A when tools are docked", () => {
    const { s, handler } = setUp();
    (s.env as { dockIds: string[] }).dockIds = ["snippets"];
    const toggle = vi.spyOn(s, "toggleDock").mockImplementation(() => {});
    expect(handler(key("A", "KeyA", { ctrlKey: true, shiftKey: true }))).toBe(
      false,
    );
    expect(toggle).toHaveBeenCalled();
  });

  it("handles Mac line keys and clear", () => {
    mac.on = true;
    const { term, input, handler } = setUp();
    expect(handler(key("ArrowLeft", "ArrowLeft", { metaKey: true }))).toBe(
      false,
    );
    expect(input).toHaveBeenCalledWith("\x01");
    const clear = vi.spyOn(term, "clear");
    expect(handler(key("k", "KeyK", { metaKey: true }))).toBe(false);
    expect(clear).toHaveBeenCalled();
  });

  it("hands app shortcuts to the shell handler", () => {
    const { handler } = setUp();
    const shell = vi.fn((e: KeyboardEvent) => {
      if (e.code === "ArrowRight") e.preventDefault();
    });
    // No handler: the key just goes up.
    expect(
      handler(key("]", "BracketRight", { ctrlKey: true, shiftKey: true })),
    ).toBe(false);
    globalShortcutHandler.current = shell;
    expect(
      handler(key("]", "BracketRight", { ctrlKey: true, shiftKey: true })),
    ).toBe(false);
    expect(handler(key("2", "Digit2", { altKey: true }))).toBe(false);
    expect(handler(key("ArrowRight", "ArrowRight", { altKey: true }))).toBe(
      false,
    );
    expect(shell).toHaveBeenCalledTimes(3);
    // A pane key core did not use goes on to the shell.
    expect(handler(key("ArrowLeft", "ArrowLeft", { altKey: true }))).toBe(true);
  });

  it("gives an unused Ctrl+Shift+Enter to a program that asked", () => {
    const { s, handler } = setUp();
    let zoomed = false;
    globalShortcutHandler.current = (e) => {
      if (zoomed) e.preventDefault();
    };
    const taken = vi.fn(() => true);
    let flags = 0;
    s.kitty = { flags: () => flags, handleKeyDown: taken } as never;
    const enter = () =>
      key("Enter", "Enter", { ctrlKey: true, shiftKey: true });

    expect(handler(enter())).toBe(false);
    expect(taken).not.toHaveBeenCalled();
    flags = 1;
    expect(handler(enter())).toBe(false);
    expect(taken).toHaveBeenCalledTimes(1);
    zoomed = true;
    expect(handler(enter())).toBe(false);
    expect(taken).toHaveBeenCalledTimes(1);
    // A pop out window has no shell, so there is nothing to zoom.
    globalShortcutHandler.current = null;
    expect(handler(enter())).toBe(false);
    expect(taken).toHaveBeenCalledTimes(2);
  });

  it("zooms the font", () => {
    const { s, handler } = setUp();
    const zoom = vi.spyOn(s, "changeFontSize").mockImplementation(() => {});
    expect(handler(key("+", "Equal", { ctrlKey: true }))).toBe(false);
    expect(handler(key("-", "Minus", { metaKey: true }))).toBe(false);
    expect(zoom.mock.calls).toEqual([[1], [-1]]);
  });

  it("sends browser shortcuts as control keys", () => {
    const { input, handler } = setUp();
    expect(handler(key("w", "KeyW", { ctrlKey: true, altKey: true }))).toBe(
      false,
    );
    expect(input).toHaveBeenCalledWith("\x17");
  });

  it("sends them as Ctrl keys to a program that asked for kitty keys", () => {
    const { s, input, handler } = setUp();
    const down = vi.fn((_event: KeyboardEvent) => true);
    const up = vi.fn();
    s.kitty = { flags: () => 1, handleKeyDown: down, handleKeyUp: up } as never;

    expect(handler(key("q", "KeyQ", { ctrlKey: true, altKey: true }))).toBe(
      false,
    );
    const sent = down.mock.calls[0][0];
    expect([sent.key, sent.ctrlKey, sent.altKey]).toEqual(["q", true, false]);
    expect(up).toHaveBeenCalledWith(sent);
    expect(input).not.toHaveBeenCalled();
  });

  it("gives other keys to completion, then the shell", () => {
    const { s, handler } = setUp();
    const complete = vi
      .spyOn(s.autocomplete, "handleKey")
      .mockReturnValueOnce(false)
      .mockReturnValueOnce(undefined as never);
    expect(handler(key("Tab", "Tab"))).toBe(false);
    expect(handler(key("x", "KeyX"))).toBe(true);
    expect(complete).toHaveBeenCalledTimes(2);
  });
});
