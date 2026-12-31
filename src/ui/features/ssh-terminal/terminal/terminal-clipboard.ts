import { getClientPreference } from "@/app-api";
import type { Terminal } from "@xterm/xterm";
import { isPhysicalShortcutKey } from "./terminal-key-event";
import {
  resolveTerminalContextMenuAction,
  selectedTextToCopy,
} from "./terminal-clipboard-actions";
import { peekTerminalClientSettings } from "../terminal-settings";
import type { RightClickAction } from "../../../../types/ssh-terminal/terminal-settings";

// These are account settings. Guests on a share link have no account, so they
// and a page still loading read this browser's old preference.
function userSettings() {
  return peekTerminalClientSettings()?.user;
}

export function getCopyOnSelect(): boolean {
  return (
    userSettings()?.copyOnSelect ??
    getClientPreference("copyOnSelect") === "true"
  );
}

export function getRightClickAction(): RightClickAction {
  return (
    userSettings()?.rightClickAction ??
    (getClientPreference("rightClickCopyPaste") === "false"
      ? "native"
      : "copyPaste")
  );
}

/** Off sends Ctrl+V to the shell (vim block select, lnext); Ctrl+Shift+V still pastes. */
function getCtrlVPastes(): boolean {
  return (
    userSettings()?.ctrlVPaste ?? getClientPreference("ctrlVPaste") !== "false"
  );
}

interface TerminalClipboardActions {
  writeTextToClipboard: (text: string) => Promise<unknown>;
  readTextFromClipboard: () => Promise<string>;
}

interface TerminalClipboardKeyOptions {
  /**
   * How a plain Ctrl/Cmd+V with no other modifiers is handled.
   * "native" (default, matches the SSH terminal) leaves the key alone so the
   * browser's own paste event fires - this avoids re-triggering the OS
   * clipboard permission prompt on every keystroke, but requires the caller
   * to also listen for the DOM "paste" event.
   * "explicit" reads the clipboard directly instead, for terminals with no
   * such paste event listener of their own.
   */
  plainPasteMode?: "native" | "explicit";
}

type ClipboardKey = "copy" | "copyAndClear" | "paste" | "plainPaste";

/** What a key press asks of the clipboard, whatever is selected. */
function clipboardKeyAction(e: KeyboardEvent): ClipboardKey | null {
  if (e.altKey || e.ctrlKey === e.metaKey) return null;
  if (e.metaKey && e.shiftKey) return null;
  if (isPhysicalShortcutKey(e, "KeyC", "c")) {
    return e.ctrlKey ? "copyAndClear" : "copy";
  }
  if (isPhysicalShortcutKey(e, "KeyV", "v")) {
    return e.shiftKey ? "paste" : "plainPaste";
  }
  return e.ctrlKey && !e.shiftKey && e.key === "Insert" ? "copy" : null;
}

/**
 * Shared copy/paste keyboard shortcuts for xterm-based terminals:
 * Ctrl/Cmd+C copies the current selection (Ctrl+C also clears it, matching
 * its dual use as SIGINT when nothing is selected), Ctrl+Insert copies
 * without clearing, and Ctrl+Shift+C / Ctrl+Shift+V always copy/paste
 * regardless of selection state. Returns false (having called
 * preventDefault/stopPropagation) once it has handled the event, true
 * otherwise so callers can keep processing the keydown.
 */
export function handleTerminalClipboardKeyEvent(
  e: KeyboardEvent,
  terminal: Terminal,
  { writeTextToClipboard, readTextFromClipboard }: TerminalClipboardActions,
  { plainPasteMode = "native" }: TerminalClipboardKeyOptions = {},
): boolean {
  const action = clipboardKeyAction(e);
  if (!action) return true;
  if (action === "copy" || action === "copyAndClear") {
    const selection = terminal.getSelection();
    if (!selection) return true;
    e.preventDefault();
    e.stopPropagation();
    void writeTextToClipboard(selection);
    if (action === "copyAndClear") terminal.clearSelection();
    return false;
  }
  if (action === "plainPaste") {
    if (e.ctrlKey && !getCtrlVPastes()) return true;
    // Leave the event alone so the browser's own paste event fires.
    if (plainPasteMode === "native") return false;
  }
  e.preventDefault();
  e.stopPropagation();
  void readTextFromClipboard().then((text) => {
    if (text) terminal.paste(text);
  });
  return false;
}

interface TerminalContextMenuOptions {
  /** Optional Ctrl+right-click passthrough, e.g. to open a file manager. */
  onCtrlClick?: () => void;
  /** Opens the terminal's own menu at the pointer. */
  onMenu?: (position: { x: number; y: number }) => void;
}

/**
 * Builds a "contextmenu" listener for the user's right click setting: copy
 * or paste, the terminal's menu, or the browser's menu.
 */
export function createTerminalContextMenuHandler(
  terminal: Terminal,
  { writeTextToClipboard, readTextFromClipboard }: TerminalClipboardActions,
  { onCtrlClick, onMenu }: TerminalContextMenuOptions = {},
): (e: MouseEvent) => void {
  return (e: MouseEvent) => {
    if (e.ctrlKey && onCtrlClick) {
      e.preventDefault();
      e.stopPropagation();
      onCtrlClick();
      return;
    }

    const action = resolveTerminalContextMenuAction({
      rightClickAction: getRightClickAction(),
      copyOnSelect: getCopyOnSelect(),
      hasSelection: terminal.hasSelection(),
      mouseTracking: terminal.modes.mouseTrackingMode !== "none",
      shiftKey: e.shiftKey,
    });
    if (action === "native") return;
    if (action === "app") {
      // Keep the browser menu away; the program already got the click.
      e.preventDefault();
      return;
    }
    if (action === "menu" && !onMenu) return;

    e.preventDefault();
    e.stopPropagation();
    if (action === "menu") {
      onMenu?.({ x: e.clientX, y: e.clientY });
    } else if (action === "copy") {
      const text = terminal.getSelection();
      writeTextToClipboard(text).then(() => terminal.clearSelection());
    } else {
      readTextFromClipboard().then((text) => {
        if (text) terminal.paste(text);
      });
    }
  };
}

/** Copies completed selections using the current client preference. */
export function createTerminalSelectionMouseUpHandler(
  terminal: Terminal,
  { writeTextToClipboard }: TerminalClipboardActions,
): (e: MouseEvent) => void {
  return (e: MouseEvent) => {
    const text = selectedTextToCopy({
      copyOnSelect: getCopyOnSelect(),
      button: e.button,
      selection: terminal.getSelection(),
    });
    if (text) void writeTextToClipboard(text);
  };
}
