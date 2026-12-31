export function isShiftKey(event: Pick<KeyboardEvent, "key" | "code">) {
  return (
    event.key === "Shift" ||
    event.code === "ShiftLeft" ||
    event.code === "ShiftRight"
  );
}

/**
 * The letter key, by what the layout types. A layout without Latin letters,
 * like Russian or Greek, goes by where the key sits.
 */
function isLetterKey(
  event: Pick<KeyboardEvent, "key" | "code">,
  letter: string,
) {
  const typed = event.key.toLowerCase();
  if (/^[a-z]$/.test(typed)) return typed === letter;
  return event.code === `Key${letter.toUpperCase()}`;
}

// What the digit keys 1 to 9 type without Shift on French and Czech keyboards.
const DIGIT_ROWS = ["123456789", "&é\"'(-è_ç", "+ěščřžýáí"];

/** The digit of Alt+1..9, not another character some layout types there. */
export function getAltDigitShortcut(
  event: Pick<KeyboardEvent, "key" | "code">,
) {
  const match = /^Digit([1-9])$/.exec(event.code);
  if (!match) return null;
  const digit = Number(match[1]);
  return DIGIT_ROWS.some((row) => row[digit - 1] === event.key) ? digit : null;
}

/** Ctrl+W alone, which closes the tab in the desktop app on Windows and Linux. */
export function isCloseTabKey(
  event: Pick<
    KeyboardEvent,
    "key" | "code" | "ctrlKey" | "altKey" | "shiftKey" | "metaKey"
  >,
) {
  return (
    event.ctrlKey &&
    !event.altKey &&
    !event.shiftKey &&
    !event.metaKey &&
    isLetterKey(event, "w")
  );
}

/** Match two consecutive Shift presses, never a typing or IME sequence. */
export function createCommandPaletteShortcutMatcher() {
  let lastShift: number | null = null;
  const reset = () => {
    lastShift = null;
  };
  const matches = (event: KeyboardEvent, now = Date.now()): boolean => {
    if (
      event.defaultPrevented ||
      event.isComposing ||
      event.keyCode === 229 ||
      event.repeat ||
      event.altKey
    ) {
      reset();
      return false;
    }
    if (isShiftKey(event) && !event.ctrlKey && !event.metaKey) {
      const matched = lastShift !== null && now - lastShift < 300;
      lastShift = matched ? null : now;
      return matched;
    }
    reset();
    // Ctrl+K belongs to the shell while a terminal has focus.
    const target = event.target as Element | null;
    if (event.ctrlKey && target?.closest?.(".xterm")) return false;
    return (
      (event.ctrlKey || event.metaKey) &&
      !event.shiftKey &&
      isLetterKey(event, "k")
    );
  };
  return { matches, reset };
}
