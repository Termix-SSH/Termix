/**
 * `?open=` links, used by the installed icon's shortcuts and by a clicked
 * alert. It is taken off the address at once and waits for the app.
 */

const KEY = "termix.openLink";

export interface OpenLink {
  open: "hosts" | "quick-connect" | "last-host" | "alerts";
  alert?: number;
}

const PLACES = ["hosts", "quick-connect", "last-host", "alerts"];

export function captureOpenLink(): void {
  const url = new URL(window.location.href);
  const open = url.searchParams.get("open");
  // The marker that skipped the offline page is not wanted past the load.
  const direct = url.searchParams.has("termix-direct");
  if (!open && !direct) return;
  if (open && PLACES.includes(open)) {
    const alert = Number(url.searchParams.get("alert")) || undefined;
    try {
      sessionStorage.setItem(KEY, JSON.stringify({ open, alert }));
    } catch {
      return;
    }
  }
  for (const name of ["open", "alert", "termix-direct"]) {
    url.searchParams.delete(name);
  }
  window.history.replaceState(window.history.state, "", url);
}

export function takeOpenLink(): OpenLink | null {
  try {
    const raw = sessionStorage.getItem(KEY);
    if (!raw) return null;
    sessionStorage.removeItem(KEY);
    return JSON.parse(raw) as OpenLink;
  } catch {
    return null;
  }
}
