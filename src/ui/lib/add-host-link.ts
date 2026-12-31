/**
 * The add host link a page was opened with. It is taken off the address bar
 * at once, so it survives signing in and is not left in the history.
 */
const KEY = "termix.addHostLink";
const MARK = "#add-host&";

let heard: (() => void) | null = null;

function keep(): void {
  if (!window.location.hash.startsWith(MARK)) return;
  try {
    sessionStorage.setItem(KEY, window.location.hash);
  } catch {
    return;
  }
  window.history.replaceState(
    window.history.state,
    "",
    window.location.pathname + window.location.search,
  );
  heard?.();
}

/** Run before anything else reads or rewrites the address. */
export function captureAddHostLink(): void {
  keep();
  window.addEventListener("hashchange", keep);
}

/** Calls `listener` for a link that is waiting, and for later ones. */
export function onAddHostLink(listener: (fragment: string) => void) {
  const take = () => {
    const fragment = sessionStorage.getItem(KEY);
    if (!fragment) return;
    sessionStorage.removeItem(KEY);
    listener(fragment);
  };
  heard = take;
  take();
  return () => {
    heard = null;
  };
}
