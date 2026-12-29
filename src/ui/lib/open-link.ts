/**
 * `?open=` links, used by the installed icon's shortcuts, by a clicked alert
 * and by the desktop app, which sends people to their account on the server.
 * It is taken off the address at once and waits for the app.
 */

const KEY = "termix.openLink";

export interface OpenLink {
  open: "hosts" | "quick-connect" | "last-host" | "alerts" | "account";
  alert?: number;
}

const PLACES = ["hosts", "quick-connect", "last-host", "alerts", "account"];

export function captureOpenLink(): void {
  const { pathname, search, hash } = window.location;
  const query = new URLSearchParams(search);
  const open = query.get("open");
  // The marker that skipped the offline page is not wanted past the load.
  if (!open && !query.has("termix-direct")) return;
  if (open && PLACES.includes(open)) {
    const alert = Number(query.get("alert")) || undefined;
    try {
      sessionStorage.setItem(KEY, JSON.stringify({ open, alert }));
    } catch {
      return;
    }
  }
  for (const name of ["open", "alert", "termix-direct"]) query.delete(name);
  const rest = query.toString();
  window.history.replaceState(
    window.history.state,
    "",
    `${pathname}${rest ? `?${rest}` : ""}${hash}`,
  );
}

export function hasOpenLink(): boolean {
  try {
    return sessionStorage.getItem(KEY) !== null;
  } catch {
    return false;
  }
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
