import { copyCount, noteCopy } from "@/lib/clipboard-copies";

/**
 * Takes a copied password off the browser's clipboard after a while. Loaded
 * with the first password copied.
 *
 * A page may only look at the clipboard when the person has allowed it, and
 * is never the one to ask here. Without that it empties the clipboard only
 * when nothing else was copied in Termix since. Most browsers also want the
 * page in front, and some a click or key press, so it waits for those.
 */

let stop: (() => void) | null = null;

async function mayRead(): Promise<boolean> {
  if (!navigator.clipboard?.readText) return false;
  try {
    const { state } = await navigator.permissions.query({
      name: "clipboard-read" as PermissionName,
    });
    return state === "granted";
  } catch {
    return false;
  }
}

/** Over plain HTTP a copy event is the only way in. */
function emptyWithCommand(): boolean {
  const empty = (event: ClipboardEvent) => {
    event.stopImmediatePropagation();
    event.preventDefault();
    event.clipboardData?.setData("text/plain", "");
  };
  window.addEventListener("copy", empty, { capture: true });
  try {
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    window.removeEventListener("copy", empty, { capture: true });
  }
}

async function empty(): Promise<boolean> {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText("");
      return true;
    } catch {
      // Not in front, or it wants a click first.
    }
  }
  return emptyWithCommand();
}

/** Call right after `secret` was copied. */
export function clearLater(secret: string, seconds: number): void {
  stop?.();
  const copied = copyCount();
  const events = ["focus", "pointerup", "keyup"] as const;
  let busy = false;

  const done = () => {
    clearTimeout(timer);
    for (const event of events)
      window.removeEventListener(event, attempt, { capture: true });
    document.removeEventListener("copy", noteCopy, { capture: true });
    document.removeEventListener("cut", noteCopy, { capture: true });
    if (stop === done) stop = null;
  };

  async function attempt() {
    if (busy) return;
    if (copyCount() !== copied) return done();
    if (!document.hasFocus()) return;
    busy = true;
    try {
      if (await mayRead()) {
        const now = await navigator.clipboard?.readText().catch(() => null);
        if (now !== null && now !== secret) return done();
      }
      if (copyCount() !== copied || (await empty())) done();
    } finally {
      busy = false;
    }
  }

  const timer = setTimeout(() => {
    for (const event of events)
      window.addEventListener(event, attempt, { capture: true });
    void attempt();
  }, seconds * 1000);
  // Copying with the keyboard or the browser's own menu counts too.
  document.addEventListener("copy", noteCopy, { capture: true });
  document.addEventListener("cut", noteCopy, { capture: true });
  stop = done;
}
