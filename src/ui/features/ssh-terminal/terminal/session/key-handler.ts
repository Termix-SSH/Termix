import type { SessionBase } from "./session-base";
import { sessionClipboard } from "./clipboard";
import { getAndroidHardwareKeySequence } from "../android-hardware-keyboard";
import { handleTerminalClipboardKeyEvent } from "../terminal-clipboard";
import {
  getMacLineNavigationSequence,
  isMacClearKey,
} from "../../lib/mac-line-navigation";
import { isPaneNavHotkey } from "../../lib/pane-nav-hotkey";
import {
  dispatchKeybindingAction,
  isOwnKeybindingAction,
  isTerminalKeybindingAction,
} from "../../lib/keybinding-dispatch";
import { getTerminalFontZoomDirection } from "../../look/terminal-font-zoom";
import { globalShortcutHandler } from "@/lib/global-shortcut-handler";
import { isTabJumpHotkey } from "@/lib/tab-jump-hotkey";
import { commandJumpDirection } from "../shell/jump-key";
import { findMatchingKeybinding } from "@/lib/keybinding-match";
import { runKeybindingAction } from "@/app-api";

const GLOBAL_CODES = [
  "BracketRight",
  "BracketLeft",
  "Backslash",
  "Minus",
  "Enter",
  "KeyL",
];

const only = (
  e: KeyboardEvent,
  mods: { ctrl?: boolean; alt?: boolean; shift?: boolean; meta?: boolean },
) =>
  e.ctrlKey === !!mods.ctrl &&
  e.altKey === !!mods.alt &&
  e.shiftKey === !!mods.shift &&
  e.metaKey === !!mods.meta;

/** Ctrl with a letter, in whichever way the program listens. */
function sendControlKey(s: SessionBase, key: string, code: string): void {
  const event = new KeyboardEvent("keydown", { key, code, ctrlKey: true });
  if (s.kitty?.handleKeyDown(event)) {
    // The real key up has Alt down, so the release goes out now.
    s.kitty.handleKeyUp(event);
    return;
  }
  s.sendUserInput(String.fromCharCode(key.charCodeAt(0) - 96));
}

/** Runs a custom keybinding. True when used, "pass" to leave the key to the shell. */
function runCustomBinding(s: SessionBase, e: KeyboardEvent): "pass" | boolean {
  const term = s.term;
  if (!term) return false;
  const matched = findMatchingKeybinding(e, s.customKeybindings);
  if (!matched) return false;
  // In a plugin view a key bound to another plugin's or the shell's action
  // is left alone, so it reaches the shell, which runs it.
  if (
    !globalShortcutHandler.current &&
    !isOwnKeybindingAction(matched.action.type)
  ) {
    return "pass";
  }
  const hc = s.props.hostConfig;
  const send = (data: string) => s.sendUserInput(data);
  return isTerminalKeybindingAction(matched.action.type)
    ? dispatchKeybindingAction(matched.action, {
        terminal: term,
        webSocketRef: {
          get current() {
            return s.ws;
          },
          set current(ws) {
            s.ws = ws;
          },
        },
        send,
        ...sessionClipboard(s),
      })
    : runKeybindingAction(matched.action, {
        host: {
          id: hc.id,
          ip: hc.ip,
          username: hc.username,
          port: hc.port,
          name: hc.name,
        },
        send,
      });
}

/** "used" keeps the key from everyone, "leave" only from the shell. */
type KeyResult = "used" | "leave" | null;
type KeyStep = (s: SessionBase, e: KeyboardEvent) => KeyResult;

const letter = (e: KeyboardEvent) => e.key.toLowerCase();

const customBinding: KeyStep = (s, e) => {
  // Bindings never take the keys of an open completion list.
  if (s.state.autocomplete) return null;
  const ran = runCustomBinding(s, e);
  if (ran === "pass") return "leave";
  return ran ? "used" : null;
};

const search: KeyStep = (s, e) => {
  if (s.state.showSearch && e.key === "Escape" && only(e, {})) {
    s.search.close();
    return "used";
  }
  if (
    (e.ctrlKey || e.metaKey) &&
    !e.altKey &&
    !e.shiftKey &&
    letter(e) === "f"
  ) {
    s.search.open(s.state.searchAll);
    return "used";
  }
  return null;
};

/** Keys that send something else than xterm would, on Android and a Mac. */
const platformKey: KeyStep = (s, e) => {
  const android = navigator.userAgent.includes("Android")
    ? getAndroidHardwareKeySequence(
        e,
        s.term?.modes.applicationCursorKeysMode ?? false,
        s.env.config.backspaceMode,
      )
    : null;
  const sequence = android || getMacLineNavigationSequence(e);
  if (sequence) {
    s.sendUserInput(sequence);
    return "used";
  }
  if (!isMacClearKey(e)) return null;
  s.term?.clear();
  return "used";
};

const dockKey: KeyStep = (s, e) => {
  if (
    s.env.dockIds.length === 0 ||
    !only(e, { ctrl: true, shift: true }) ||
    letter(e) !== "a"
  )
    return null;
  s.toggleDock();
  return "used";
};

const jumpKey: KeyStep = (s, e) => {
  // With no commands marked the key goes to the shell as before.
  const jump = commandJumpDirection(e);
  return jump && s.shell?.marks.jump(jump) ? "used" : null;
};

/** xterm swallows every keydown, so app shortcuts go to the shell here. */
const appShortcut: KeyStep = (s, e) => {
  // In a plugin view there is no handler: the key goes up instead.
  const app = globalShortcutHandler.current;
  if (only(e, { ctrl: true, shift: true }) && GLOBAL_CODES.includes(e.code)) {
    if (app) {
      e.stopPropagation();
      app(e);
    }
    // Enter only zooms a split pane. With nothing to zoom, a program that
    // asked for every key gets it.
    const unused = e.code === "Enter" && !e.defaultPrevented;
    if (!unused || !s.kitty?.flags()) return "leave";
  }
  // Only keep the key when core moved to another pane. Otherwise it goes
  // to the shell, where Alt+Arrow jumps a word.
  if (isPaneNavHotkey(e)) {
    app?.(e);
    if (e.defaultPrevented) return "used";
  }
  if (!isTabJumpHotkey(e)) return null;
  if (app) {
    e.stopPropagation();
    app(e);
  }
  return "leave";
};

const zoomKey: KeyStep = (s, e) => {
  const zoom = getTerminalFontZoomDirection(e);
  if (zoom === 0) return null;
  s.changeFontSize(zoom);
  return "used";
};

/**
 * The browser keeps Ctrl+W, T, N and Q, so Ctrl+Alt stands in for them, also
 * for a program that asked for kitty keys.
 */
const browserKey: KeyStep = (s, e) => {
  const key = letter(e);
  if (!only(e, { ctrl: true, alt: true }) || !"wtnq".includes(key)) return null;
  sendControlKey(s, key, e.code);
  return "used";
};

/**
 * xterm's custom key handler. The order matters: custom bindings first, then
 * search, platform keys, app shortcuts, zoom, clipboard, then history
 * completion.
 */
export function createKeyHandler(s: SessionBase) {
  const clipboard = sessionClipboard(s);
  const clipboardKey: KeyStep = (_session, e) =>
    s.term && !handleTerminalClipboardKeyEvent(e, s.term, clipboard)
      ? "leave"
      : null;
  const steps = [
    customBinding,
    search,
    platformKey,
    dockKey,
    jumpKey,
    appShortcut,
    zoomKey,
    clipboardKey,
    browserKey,
  ];
  return (e: KeyboardEvent): boolean => {
    if (e.type === "keyup") s.kitty?.handleKeyUp(e);
    if (e.type !== "keydown" || !s.term) return true;
    for (const step of steps) {
      const result = step(s, e);
      if (!result) continue;
      if (result === "used") {
        e.preventDefault();
        e.stopPropagation();
      }
      return false;
    }
    const passed = s.autocomplete.handleKey(e);
    if (passed === false) return false;
    return s.kitty?.handleKeyDown(e) ? false : (passed ?? true);
  };
}
