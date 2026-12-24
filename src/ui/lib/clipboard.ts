import type { DesktopClipboard } from "@/types/desktop-bridge";
import { readLocal, saveLocal } from "./local-storage";

const CLEAR_KEY = "termix.clearCopiedSecrets";
/** Seconds a copied password stays on the clipboard. 0 leaves it there. */
export const CLEAR_AFTER_CHOICES = [10, 30, 60, 120, 300, 0];
const CLEAR_AFTER_DEFAULT = 30;

export function clearAfter(): number {
  const saved = readLocal(CLEAR_KEY);
  return saved !== null && CLEAR_AFTER_CHOICES.includes(Number(saved))
    ? Number(saved)
    : CLEAR_AFTER_DEFAULT;
}

export function setClearAfter(seconds: number): void {
  saveLocal(CLEAR_KEY, String(seconds));
}

let copies = 0;

/** Every copy Termix makes counts, so clearing a password never eats a later one. */
export function noteCopy(): void {
  copies += 1;
}

export function copyCount(): number {
  return copies;
}

/**
 * Copies text to the clipboard, working around environments where the async
 * Clipboard API is unavailable - notably Brave and any non-HTTPS origin, where
 * `navigator.clipboard` is undefined. Tries the Electron bridge first, then the
 * async Clipboard API, then a hidden-textarea execCommand fallback.
 *
 * Returns true on success so callers can decide whether to show a success or
 * error toast. `secret` is for passwords, tokens and keys: they leave the
 * clipboard again after the time picked in Settings. "check" is for commands,
 * which are only treated that way when they hold one.
 */
export async function copyToClipboard(
  text: string,
  { secret = false }: { secret?: boolean | "check" } = {},
): Promise<boolean> {
  const desktop: DesktopClipboard | undefined = window.electronClipboard;
  if (desktop?.writeSecret && (await holdsSecret(text, secret))) {
    try {
      await desktop.writeSecret(text, clearAfter());
      return true;
    } catch {
      // fall through to a plain copy
    }
  }
  const copied = await writeText(text);
  if (!copied) return false;
  noteCopy();
  if (secret && clearAfter() > 0) {
    const mine = copyCount();
    // The copy came first: browsers only allow it right after the click.
    void (async () => {
      if (!(await holdsSecret(text, secret))) return;
      const { clearLater } = await import("./secret-clipboard");
      if (copyCount() === mine) clearLater(text, clearAfter());
    })();
  }
  return true;
}

async function holdsSecret(
  text: string,
  secret: boolean | "check",
): Promise<boolean> {
  if (secret !== "check") return secret;
  return (await import("@/types/command-secrets")).looksLikeSecret(text);
}

async function writeText(text: string): Promise<boolean> {
  if (window.electronClipboard) {
    try {
      await window.electronClipboard.writeText(text);
      return true;
    } catch {
      // fall through to browser approaches
    }
  }

  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // fall through to the legacy fallback
    }
  }

  return legacyCopy(text);
}

function legacyCopy(text: string): boolean {
  const textarea = document.createElement("textarea");
  const previousFocus = document.activeElement;
  // A modal menu or dialog keeps focus inside itself until it closes.
  const container =
    previousFocus?.closest(
      '[role="menu"], [role="dialog"], [role="alertdialog"], dialog',
    ) ?? document.body;
  try {
    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.tabIndex = -1;
    textarea.style.position = "fixed";
    textarea.style.inset = "0 auto auto 0";
    textarea.style.opacity = "0";
    container.appendChild(textarea);
    textarea.focus({ preventScroll: true });
    textarea.select();
    return document.activeElement === textarea && document.execCommand("copy");
  } catch {
    return false;
  } finally {
    const restoreFocus = document.activeElement === textarea;
    textarea.remove();
    if (restoreFocus && previousFocus instanceof HTMLElement) {
      previousFocus.focus({ preventScroll: true });
    }
  }
}

/**
 * Reads text from the clipboard, working around environments where the async
 * Clipboard API is unavailable - notably any non-HTTPS origin, where
 * `navigator.clipboard.readText` is undefined. Tries the Electron bridge
 * first, then the async Clipboard API, then a hidden-textarea execCommand
 * fallback (which still works over plain HTTP in Chromium-based browsers).
 *
 * Returns an empty string if every approach fails.
 */
export async function readFromClipboard(): Promise<string> {
  if (window.electronClipboard) {
    try {
      return await window.electronClipboard.readText();
    } catch {
      // fall through to browser approaches
    }
  }

  if (navigator.clipboard?.readText) {
    try {
      return await navigator.clipboard.readText();
    } catch {
      // fall through to the legacy fallback
    }
  }

  return legacyPaste();
}

function legacyPaste(): string {
  try {
    const textarea = document.createElement("textarea");
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.inset = "0 auto auto 0";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.focus();
    const ok = document.execCommand("paste");
    const text = ok ? textarea.value : "";
    document.body.removeChild(textarea);
    return text;
  } catch {
    return "";
  }
}

/**
 * Copies a PNG picture. Browsers only do it on HTTPS and localhost, and have
 * no fallback, so false means it can't be done here. The picture may still be
 * on its way: Safari wants the copy to start inside the click.
 */
export async function copyImageToClipboard(
  picture: Promise<Blob>,
): Promise<boolean> {
  if (!navigator.clipboard) return false;
  try {
    await navigator.clipboard.write([
      new ClipboardItem({ "image/png": picture }),
    ]);
    noteCopy();
    return true;
  } catch {
    return false;
  }
}

/** A picture on the clipboard, for a click on Paste. Null when there is none. */
export async function readImageFromClipboard(): Promise<Blob | null> {
  try {
    for (const item of await navigator.clipboard.read()) {
      const type = item.types.find((each) => each.startsWith("image/"));
      if (type) return await item.getType(type);
    }
  } catch {
    // Not allowed, or not on this browser.
  }
  return null;
}
