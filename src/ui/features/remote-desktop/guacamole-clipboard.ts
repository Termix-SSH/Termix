import Guacamole from "guacamole-common-js";
import { isNonLatinLetter } from "./guacamole-meta-key.ts";
import { NOTHING, readTransfer, type LocalPaste } from "./local-paste.ts";

export type { LocalPaste } from "./local-paste.ts";

const CONTROL_LEFT_KEYSYM = 0xffe3;
const SUPER_LEFT_KEYSYM = 0xffeb;
const SHIFT_LEFT_KEYSYM = 0xffe1;
const INSERT_KEYSYM = 0xff63;
const V_KEYSYM = 0x76;

interface ClipboardOutputStream {
  sendBlob(data: string): void;
  sendEnd(): void;
}

export interface GuacamoleClipboardClient {
  createClipboardStream(mimetype: string): ClipboardOutputStream;
  sendKeyEvent(pressed: number, keysym: number): void;
}

/** The V key, also on a layout where it types a Cyrillic or Greek letter. */
function isVKey(event: { key: string; code?: string }): boolean {
  return (
    event.key.toLowerCase() === "v" ||
    (event.code === "KeyV" && isNonLatinLetter(event.key))
  );
}

export function isPasteShortcut(
  event: Pick<KeyboardEvent, "altKey" | "ctrlKey" | "key" | "metaKey"> &
    Partial<Pick<KeyboardEvent, "code" | "shiftKey">>,
): boolean {
  return (
    !event.altKey &&
    (((event.ctrlKey || event.metaKey) && isVKey(event)) ||
      (!event.ctrlKey &&
        !event.metaKey &&
        event.shiftKey === true &&
        event.key === "Insert"))
  );
}

/** The key that pastes: Command on a Mac, Ctrl everywhere else. */
export function pasteModifierFor(protocol: string | undefined): number {
  return protocol === "ard" ? SUPER_LEFT_KEYSYM : CONTROL_LEFT_KEYSYM;
}

export function pasteTextToRemote(
  client: GuacamoleClipboardClient,
  text: string,
  modifier: number = CONTROL_LEFT_KEYSYM,
  pressedKeys: Readonly<Record<number, boolean>> = {},
  useInsert = false,
): void {
  const stream = client.createClipboardStream("text/plain");
  const writer = new Guacamole.StringWriter(stream);
  writer.sendText(text);
  writer.sendEnd();
  sendPasteKeys(client, modifier, pressedKeys, useInsert);
}

/** Presses the paste shortcut in the session without touching its clipboard. */
export function sendPasteKeys(
  client: Pick<GuacamoleClipboardClient, "sendKeyEvent">,
  modifier: number = CONTROL_LEFT_KEYSYM,
  pressedKeys: Readonly<Record<number, boolean>> = {},
  useInsert = false,
): void {
  // Guacamole tracks browser Command as Meta, translated to Super for ARD.
  const modifierKeys = useInsert
    ? [SHIFT_LEFT_KEYSYM, 0xffe2]
    : modifier === SUPER_LEFT_KEYSYM
      ? [SUPER_LEFT_KEYSYM, 0xffec, 0xffe7, 0xffe8]
      : [CONTROL_LEFT_KEYSYM, 0xffe4];
  const pasteModifier = useInsert ? SHIFT_LEFT_KEYSYM : modifier;
  const pasteKey = useInsert ? INSERT_KEYSYM : V_KEYSYM;
  const held = modifierKeys.some((key) => pressedKeys[key]);
  if (!held) client.sendKeyEvent(1, pasteModifier);
  try {
    client.sendKeyEvent(1, pasteKey);
    client.sendKeyEvent(0, pasteKey);
  } finally {
    if (!held) client.sendKeyEvent(0, pasteModifier);
  }
}

/**
 * Firefox only fires `paste` on editable elements, so a paste shortcut on the
 * display moves focus to this hidden textarea long enough for the browser to
 * paste into it, then hands the text over and puts focus back.
 */
export function createPasteCatcher(
  displayElement: HTMLElement,
  onPaste: (paste: LocalPaste, useInsert?: boolean) => void,
): { element: HTMLTextAreaElement; capture: (useInsert?: boolean) => void } {
  const { ownerDocument } = displayElement;
  const element = ownerDocument.createElement("textarea");
  element.setAttribute("aria-hidden", "true");
  element.tabIndex = -1;
  // Off screen, fixed so focusing it never scrolls the page.
  element.className =
    "pointer-events-none fixed top-0 -inset-s-full size-icon opacity-0";

  const restore = () => {
    element.value = "";
    if (ownerDocument.activeElement === element) {
      displayElement.focus({ preventScroll: true });
    }
  };

  let waiting = false;
  let useInsert: boolean | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const finish = (paste: LocalPaste) => {
    if (!waiting) return;
    waiting = false;
    clearTimeout(timer);
    restore();
    if (useInsert) onPaste(paste, true);
    else onPaste(paste);
  };

  element.addEventListener("paste", (event) => {
    event.preventDefault();
    finish(readTransfer(event.clipboardData));
  });

  return {
    element,
    capture(insert) {
      element.value = "";
      waiting = true;
      useInsert = insert;
      element.focus({ preventScroll: true });
      // No paste event follows when the clipboard has nothing the page may read.
      clearTimeout(timer);
      timer = setTimeout(() => finish(NOTHING), 200);
    },
  };
}

/**
 * Remembers the last text that went either way, so a paste only replaces the
 * session's clipboard when the local one really changed. Otherwise files or
 * rich text copied inside the session would be swapped for plain text.
 */
export function createClipboardSync() {
  let last: string | null = null;
  return {
    /** True when this local text should be sent before pasting. */
    shouldSend(text: string): boolean {
      if (!text || text === last) return false;
      last = text;
      return true;
    },
    /** Text that came from the session or was sent to it. */
    note(text: string): void {
      last = text;
    },
  };
}

/**
 * Catches Ctrl+V (and Shift+Insert) on the display and sends this computer's
 * clipboard first. Reading navigator.clipboard outside a user gesture is
 * often denied, but the paste event carries it under the browser's
 * normal rules, so it is used on every browser.
 */
export function bindPasteCapture(
  displayElement: HTMLElement,
  isCurrent: () => boolean,
  onPaste: (paste: LocalPaste, useInsert?: boolean) => void,
): ReturnType<typeof createPasteCatcher> {
  const catcher = createPasteCatcher(displayElement, (paste, useInsert) => {
    if (isCurrent()) onPaste(paste, useInsert);
  });
  displayElement.addEventListener(
    "keydown",
    (event) => {
      if (isPasteShortcut(event)) {
        event.stopImmediatePropagation();
        catcher.capture(event.key === "Insert");
      }
    },
    true,
  );
  displayElement.addEventListener(
    "paste",
    (event) => {
      if (!isCurrent()) return;
      const paste = readTransfer(event.clipboardData);
      if (!paste.text && !paste.picture && !paste.files) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      onPaste(paste);
    },
    true,
  );
  return catcher;
}

/** Reads text the remote put on its clipboard. Other types are ignored. */
export function readRemoteText(
  stream: Guacamole.InputStream,
  mimetype: string,
  done: (text: string) => void,
): void {
  if (mimetype !== "text/plain") return;
  const reader = new Guacamole.StringReader(stream);
  let data = "";
  reader.ontext = (text: string) => {
    data += text;
  };
  reader.onend = () => done(data);
}

/** Puts text on the remote's clipboard. */
export function sendRemoteText(client: Guacamole.Client, text: string): void {
  const writer = new Guacamole.StringWriter(
    client.createClipboardStream("text/plain"),
  );
  writer.sendText(text);
  writer.sendEnd();
}
