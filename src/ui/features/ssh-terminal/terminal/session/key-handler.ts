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

/**
 * xterm's custom key handler. The order is the old component's, and it
 * matters: custom bindings first, then search, platform keys, app
 * shortcuts, zoom, clipboard, then history completion.
 */
export function createKeyHandler(s: SessionBase) {
  const clipboard = sessionClipboard(s);
  const take = (e: KeyboardEvent) => {
    e.preventDefault();
    e.stopPropagation();
    return false;
  };
  return (e: KeyboardEvent): boolean => {
    const term = s.term;
    if (e.type === "keyup") s.kitty?.handleKeyUp(e);
    if (e.type !== "keydown" || !term) return true;

    // Bindings never take the keys of an open completion list.
    if (!s.state.autocomplete) {
      const used = runCustomBinding(s, e);
      if (used === "pass") return false;
      if (used) return take(e);
    }

    if (s.state.showSearch && e.key === "Escape" && only(e, {})) {
      s.search.close();
      return take(e);
    }
    if (
      (e.ctrlKey || e.metaKey) &&
      !e.altKey &&
      !e.shiftKey &&
      e.key.toLowerCase() === "f"
    ) {
      s.search.open(s.state.searchAll);
      return take(e);
    }

    if (navigator.userAgent.includes("Android")) {
      const sequence = getAndroidHardwareKeySequence(
        e,
        term.modes.applicationCursorKeysMode,
        s.env.config.backspaceMode,
      );
      if (sequence) {
        s.sendUserInput(sequence);
        return take(e);
      }
    }

    if (
      s.env.dockIds.length > 0 &&
      only(e, { ctrl: true, shift: true }) &&
      e.key.toLowerCase() === "a"
    ) {
      s.toggleDock();
      return take(e);
    }
    const macLineNav = getMacLineNavigationSequence(e);
    if (macLineNav) {
      s.sendUserInput(macLineNav);
      return take(e);
    }
    if (isMacClearKey(e)) {
      term.clear();
      return take(e);
    }

    // With no commands marked the key goes to the shell as before.
    const jump = commandJumpDirection(e);
    if (jump && s.shell?.marks.jump(jump)) return take(e);

    // xterm swallows every keydown, so app shortcuts go to the shell here.
    if (only(e, { ctrl: true, shift: true }) && GLOBAL_CODES.includes(e.code)) {
      // In a plugin view there is no handler: let the key go up instead.
      const app = globalShortcutHandler.current;
      if (app) {
        e.stopPropagation();
        app(e);
      }
      // Enter only zooms a split pane. With nothing to zoom, a program that
      // asked for every key gets it.
      const unused = e.code === "Enter" && !e.defaultPrevented;
      if (!unused || !s.kitty?.flags()) return false;
    }
    // Only keep the key when core moved to another pane. Otherwise it goes
    // to the shell, where Alt+Arrow jumps a word.
    if (isPaneNavHotkey(e)) {
      globalShortcutHandler.current?.(e);
      if (e.defaultPrevented) {
        e.stopPropagation();
        return false;
      }
    }
    if (isTabJumpHotkey(e)) {
      if (globalShortcutHandler.current) {
        e.stopPropagation();
        globalShortcutHandler.current(e);
      }
      return false;
    }

    const zoom = getTerminalFontZoomDirection(e);
    if (zoom !== 0) {
      s.changeFontSize(zoom);
      return take(e);
    }

    if (
      !handleTerminalClipboardKeyEvent(e, term, clipboard, {
        plainPasteMode: "native",
      })
    ) {
      return false;
    }

    // The browser keeps Ctrl+W, T, N and Q, so Ctrl+Alt stands in for them,
    // also for a program that asked for kitty keys.
    if (only(e, { ctrl: true, alt: true })) {
      const key = e.key.toLowerCase();
      if (["w", "t", "n", "q"].includes(key)) {
        sendControlKey(s, key, e.code);
        return take(e);
      }
    }

    const passed = s.autocomplete.handleKey(e);
    if (passed === false) return false;
    return s.kitty?.handleKeyDown(e) ? false : (passed ?? true);
  };
}
