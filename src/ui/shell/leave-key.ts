import { toast } from "sonner";
import type { TFunction } from "i18next";
import { CONTENT_ID, SIDEBAR_ID } from "./frame/ids";

/**
 * Terminals and remote screens send every key on, Tab too. This one key always
 * comes back out, and moves between the page and the sidebar elsewhere.
 */
export const LEAVE_KEYS = ["Ctrl", "Shift", "F6"];
const TAKES_KEYS = ".xterm-helper-textarea, [data-takes-keys]";
const FOCUSABLE =
  "a[href], button:not(:disabled), input:not(:disabled), select, textarea, [tabindex]:not([tabindex='-1'])";

const shown = (element: Element) =>
  element.getClientRects().length > 0 && !element.closest("[inert]");
const last = (elements: Iterable<HTMLElement>, before: Element) =>
  [...elements]
    .filter(
      (element) =>
        shown(element) &&
        !element.matches(TAKES_KEYS) &&
        element.compareDocumentPosition(before) &
          Node.DOCUMENT_POSITION_FOLLOWING,
    )
    .at(-1);

/** Moves the focus on from where it is. */
export function moveOn() {
  const main = document.getElementById(CONTENT_ID);
  const side = document.getElementById(SIDEBAR_ID);
  const active = document.activeElement;
  if (main && active?.matches(TAKES_KEYS)) {
    const out =
      last(
        // The tool tabs sit above the stage, inside the same main part.
        (main.closest("main") ?? main).querySelectorAll<HTMLElement>(
          "[role=tab][aria-selected=true]",
        ),
        active,
      ) ?? last(main.querySelectorAll<HTMLElement>(FOCUSABLE), active);
    (out ?? side ?? main).focus();
    return;
  }
  if (side && !side.contains(active)) {
    side.focus();
    return;
  }
  const screen = [
    ...(main?.querySelectorAll<HTMLElement>(TAKES_KEYS) ?? []),
  ].find((element) => shown(element.parentElement ?? element));
  (screen ?? main)?.focus();
}

/** Listens for the key, and says it when Tab leads into a terminal. */
export function watchLeaveKey(t: TFunction) {
  let tabbed = false;
  let told = false;
  const hint = () => t("frame.leaveHint", { keys: LEAVE_KEYS.join("+") });
  const onKey = (event: KeyboardEvent) => {
    tabbed = event.key === "Tab";
    if (event.code !== "F6" || !event.ctrlKey || !event.shiftKey) return;
    if (event.altKey || event.metaKey) return;
    event.preventDefault();
    event.stopPropagation();
    moveOn();
  };
  const onPress = () => {
    tabbed = false;
  };
  const onFocus = (event: FocusEvent) => {
    const target = event.target as HTMLElement;
    if (!target.matches?.(TAKES_KEYS)) return;
    target.setAttribute("aria-description", hint());
    if (!tabbed || told) return;
    told = true;
    toast.info(hint(), { id: "leave-key" });
  };
  window.addEventListener("keydown", onKey, true);
  window.addEventListener("pointerdown", onPress, true);
  document.addEventListener("focusin", onFocus);
  return () => {
    window.removeEventListener("keydown", onKey, true);
    window.removeEventListener("pointerdown", onPress, true);
    document.removeEventListener("focusin", onFocus);
  };
}
