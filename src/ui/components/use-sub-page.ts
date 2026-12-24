import * as React from "react";

const STATE_KEY = "termixSubPage";
let nextToken = 0;
// A page that closed this tick; one opening right after reuses its entry
// (React runs effects twice in development).
let leaving: { token: number; timer: number } | null = null;
// A tab switch adds an entry that copies the state, marker included, so the
// tab index is compared too.

function isEntry(token: number, tab: unknown): boolean {
  const state = window.history.state as Record<string, unknown> | null;
  return tokenOf(state) === token && state?.termixTab === tab;
}

function tokenOf(state: unknown): number {
  const value = (state as Record<string, unknown> | null)?.[STATE_KEY];
  return typeof value === "number" ? value : 0;
}

/**
 * Browser back closes the sub page while it is open: opening one adds a
 * history entry, and leaving it any other way takes that entry back out.
 */
export function useBrowserBack(open: boolean, onBack: () => void) {
  const backRef = React.useRef(onBack);
  backRef.current = onBack;
  React.useEffect(() => {
    if (!open) return;
    const token = ++nextToken;
    let popped = false;
    const state = { ...(window.history.state ?? {}), [STATE_KEY]: token };
    const tab = state.termixTab;
    try {
      if (leaving && tokenOf(window.history.state) === leaving.token) {
        window.clearTimeout(leaving.timer);
        window.history.replaceState(state, "");
      } else window.history.pushState(state, "");
      leaving = null;
    } catch {
      return;
    }
    const onPop = (event: PopStateEvent) => {
      // Back past this page closes it; a newer sub page closing does not.
      if (tokenOf(event.state) >= token) return;
      popped = true;
      backRef.current();
    };
    window.addEventListener("popstate", onPop);
    return () => {
      window.removeEventListener("popstate", onPop);
      if (popped || !isEntry(token, tab)) return;
      if (leaving) window.clearTimeout(leaving.timer);
      leaving = {
        token,
        timer: window.setTimeout(() => {
          leaving = null;
          if (isEntry(token, tab)) window.history.back();
        }, 0),
      };
    };
  }, [open]);
}

/**
 * Props for the root of a sub page that draws its own header: Escape and
 * the browser back button go back, and focus moves in so Escape works.
 */
export function useSubPage(
  onBack: () => void,
  { history = true }: { history?: boolean } = {},
) {
  const rootRef = React.useRef<HTMLDivElement>(null);
  useBrowserBack(history, onBack);
  React.useEffect(() => {
    const root = rootRef.current;
    if (root && !root.contains(document.activeElement))
      root.focus({ preventScroll: true });
  }, []);
  return {
    ref: rootRef,
    tabIndex: -1,
    "data-slot": "sub-page",
    onKeyDown: (event: React.KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.stopPropagation();
      onBack();
    },
  };
}
