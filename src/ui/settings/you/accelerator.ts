/** The names Electron gives keys that don't type a letter or a digit. */
const NAMED: Record<string, string> = {
  Space: "Space",
  Tab: "Tab",
  Enter: "Return",
  NumpadEnter: "Return",
  Backspace: "Backspace",
  Delete: "Delete",
  Insert: "Insert",
  Home: "Home",
  End: "End",
  PageUp: "PageUp",
  PageDown: "PageDown",
  ArrowUp: "Up",
  ArrowDown: "Down",
  ArrowLeft: "Left",
  ArrowRight: "Right",
  Minus: "-",
  Equal: "=",
  BracketLeft: "[",
  BracketRight: "]",
  Backslash: "\\",
  Semicolon: ";",
  Quote: "'",
  Comma: ",",
  Period: ".",
  Slash: "/",
  Backquote: "`",
};

type Press = Pick<
  KeyboardEvent,
  "key" | "code" | "ctrlKey" | "altKey" | "shiftKey" | "metaKey"
>;

function keyOf({ key, code }: Press): string | null {
  // The letter the keyboard layout prints, not the place of the key.
  if (/^[a-z0-9]$/i.test(key)) return key.toUpperCase();
  const place = /^(?:Key|Digit)([A-Z0-9])$/.exec(code);
  if (place) return place[1];
  if (/^F([1-9]|1[0-9]|2[0-4])$/.test(code)) return code;
  return NAMED[code] ?? null;
}

/**
 * A key press as a global shortcut, or null when it can't be one: it needs
 * Ctrl, Alt or the system key, except for the F keys.
 */
export function acceleratorOf(event: Press, mac: boolean): string | null {
  const key = keyOf(event);
  if (!key) return null;
  const modifiers = [
    event.ctrlKey && "Control",
    event.altKey && "Alt",
    event.shiftKey && "Shift",
    event.metaKey && (mac ? "Command" : "Super"),
  ].filter(Boolean) as string[];
  if (
    !/^F\d+$/.test(key) &&
    !modifiers.some((modifier) => modifier !== "Shift")
  ) {
    return null;
  }
  return [...modifiers, key].join("+");
}
