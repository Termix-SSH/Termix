/// <reference types="vite/client" />
import ts from "typescript";
import Guacamole from "guacamole-common-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import displaySource from "@/features/remote-desktop/GuacamoleDisplay.tsx?raw";
import {
  remoteKeysym,
  isToggleKey,
  watchRightAlt,
} from "@/features/remote-desktop/guacamole-meta-key.js";

// Exercise the display's actual focus callback with Guacamole's real keyboard.
const source = ts.createSourceFile(
  "GuacamoleDisplay.tsx",
  displaySource,
  ts.ScriptTarget.Latest,
  true,
  ts.ScriptKind.TSX,
);
let callback: string | undefined;
function visit(node: ts.Node) {
  if (
    ts.isVariableDeclaration(node) &&
    node.name.getText(source) === "refreshKeyboardHandlers" &&
    node.initializer &&
    ts.isCallExpression(node.initializer)
  ) {
    callback = node.initializer.arguments[0].getText(source);
  }
  ts.forEachChild(node, visit);
}
visit(source);
if (!callback) throw new Error("Missing refreshKeyboardHandlers callback");
const runRefresh = new Function(
  "state",
  ts.transpileModule(
    `const { keyboardRef, clientRef, displayElementRef, isVisible, windowFocusedRef, hasKeyboardFocusRef, sessionProtocolRef, remoteKeysym, isToggleKey, systemKeysRef } = state;
    (${callback})();`,
    { compilerOptions: { target: ts.ScriptTarget.ES2022 } },
  ).outputText,
) as (state: Record<string, unknown>) => void;

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe("remote keyboard focus loss", () => {
  it.each(["window", "display", "hidden", "tab"])(
    "releases held modifiers when losing %s focus",
    (reason) => {
      const display = document.createElement("div");
      display.tabIndex = 0;
      document.body.append(display);
      display.focus();
      vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
      const keyboard = new Guacamole.Keyboard(display) as Guacamole.Keyboard & {
        press(keysym: number): boolean;
        release(keysym: number): void;
        pressed: Record<number, boolean>;
      };
      const sendKeyEvent = vi.fn();
      const state = {
        keyboardRef: { current: keyboard },
        clientRef: { current: { sendKeyEvent } },
        displayElementRef: { current: display },
        isVisible: true,
        windowFocusedRef: { current: true },
        hasKeyboardFocusRef: { current: true },
        sessionProtocolRef: { current: "vnc" },
        systemKeysRef: { current: vi.fn() },
        remoteKeysym,
        isToggleKey,
      };
      const refresh = () => runRefresh(state);
      refresh();
      const keys = [0xffeb, 0xffe3, 0xffe9]; // Windows, Ctrl, Alt
      keys.forEach((key) => keyboard.press(key));
      expect(sendKeyEvent.mock.calls).toEqual(keys.map((key) => [1, key]));

      if (reason === "window") state.windowFocusedRef.current = false;
      if (reason === "tab") state.isVisible = false;
      if (reason === "hidden") {
        vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
      }
      if (reason === "display") {
        state.hasKeyboardFocusRef.current = false;
        display.blur();
      }
      refresh();
      expect(sendKeyEvent.mock.calls.slice(3)).toEqual(
        [...keys].sort((a, b) => a - b).map((key) => [0, key]),
      );
      expect(Object.keys(keyboard.pressed)).toEqual([]);
      // The Windows keys go back to the local system with the focus.
      expect(state.systemKeysRef.current.mock.calls).toEqual([[true], [false]]);
      expect(keyboard.onkeydown).toBeNull();
      expect(keyboard.onkeyup).toBeNull();
      keyboard.press(0x6c);
      keyboard.reset();
      expect(sendKeyEvent).toHaveBeenCalledTimes(6);

      state.isVisible = true;
      state.windowFocusedRef.current = true;
      state.hasKeyboardFocusRef.current = true;
      vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
      display.focus();
      refresh();
      keyboard.press(0x6c);
      keyboard.release(0x6c);
      expect(sendKeyEvent.mock.calls.slice(6)).toEqual([
        [1, 0x6c],
        [0, 0x6c],
      ]);
    },
  );
});

describe("remote keyboard on a Mac", () => {
  it("sends the browser's Meta key as Super on ARD only", () => {
    for (const [protocol, sent] of [
      ["ard", 0xffeb],
      ["vnc", 0xffe7],
    ] as const) {
      const display = document.createElement("div");
      display.tabIndex = 0;
      document.body.append(display);
      display.focus();
      vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
      const keyboard = new Guacamole.Keyboard(display) as Guacamole.Keyboard & {
        press(keysym: number): boolean;
        release(keysym: number): void;
      };
      const sendKeyEvent = vi.fn();
      runRefresh({
        keyboardRef: { current: keyboard },
        clientRef: { current: { sendKeyEvent } },
        displayElementRef: { current: display },
        isVisible: true,
        windowFocusedRef: { current: true },
        hasKeyboardFocusRef: { current: true },
        sessionProtocolRef: { current: protocol },
        systemKeysRef: { current: vi.fn() },
        remoteKeysym,
        isToggleKey,
      });

      keyboard.press(0xffe7); // the browser's Meta key
      keyboard.press(0x63); // c
      keyboard.release(0x63);
      keyboard.release(0xffe7);

      expect(sendKeyEvent.mock.calls).toEqual([
        [1, sent],
        [1, 0x63],
        [0, 0x63],
        [0, sent],
      ]);
    }
  });
});

describe("Korean toggle keys with the real keyboard", () => {
  it.each([
    ["HangulMode", 0xff31],
    ["HanjaMode", 0xff34],
  ] as const)(
    "%s sends pulses without requiring keyup and ignores fast repeats",
    (key, keysym) => {
      vi.useFakeTimers();
      const display = document.createElement("div");
      display.tabIndex = 0;
      document.body.append(display);
      display.focus();
      // eslint-disable-next-line prefer-const -- the watcher must be added before the keyboard
      let keyboard: Guacamole.Keyboard;
      const stop = watchRightAlt(display, (toggle) => {
        keyboard.onkeydown?.(toggle);
      });
      keyboard = new Guacamole.Keyboard(display);
      const sendKeyEvent = vi.fn();
      const state = {
        keyboardRef: { current: keyboard },
        clientRef: { current: { sendKeyEvent } },
        displayElementRef: { current: display },
        isVisible: true,
        windowFocusedRef: { current: true },
        hasKeyboardFocusRef: { current: true },
        sessionProtocolRef: { current: "rdp" },
        systemKeysRef: { current: vi.fn() },
        remoteKeysym,
        isToggleKey,
      };
      runRefresh(state);
      const dispatch = (type: string, repeat = false) =>
        display.dispatchEvent(
          new KeyboardEvent(type, {
            key,
            repeat,
            bubbles: true,
            cancelable: true,
          }),
        );
      try {
        dispatch("keydown");
        // A held key repeats every 33 ms or so
        for (let i = 0; i < 5; i++) {
          vi.advanceTimersByTime(33);
          dispatch("keydown", true);
        }
        expect(sendKeyEvent.mock.calls).toEqual([
          [1, keysym],
          [0, keysym],
        ]);
        // Latching drivers can deliver another physical down without any up.
        dispatch("keydown");
        dispatch("keyup");
        dispatch("keypress");
        expect(sendKeyEvent.mock.calls).toEqual([
          [1, keysym],
          [0, keysym],
          [1, keysym],
          [0, keysym],
        ]);
        // On Windows ko-KR every later press is marked as a repeat.
        vi.advanceTimersByTime(200);
        dispatch("keydown", true);
        vi.advanceTimersByTime(80);
        dispatch("keydown", true);
        expect(sendKeyEvent).toHaveBeenCalledTimes(8);
        state.isVisible = false;
        runRefresh(state);
        dispatch("keydown");
        expect(sendKeyEvent).toHaveBeenCalledTimes(8);
      } finally {
        stop();
        keyboard.reset();
        vi.useRealTimers();
      }
    },
  );
});
