/** What this browser remembers about the last sign in, and why it ended. */

const STORAGE_KEY = "termix_auth";
const DESKTOP_MANUAL_LOGOUT_KEY = "termix_desktop_manual_logout";
const SESSION_ENDED_KEY = "termix_session_ended";
const FIRST_RUN_KEY = "termix_first_run";

function read(storage: Storage, key: string): string | null {
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

function write(storage: Storage, key: string, value: string | null): void {
  try {
    if (value === null) storage.removeItem(key);
    else storage.setItem(key, value);
  } catch {
    // Storage can be off in private windows; signing in still works.
  }
}

export function getStoredAuth(): {
  loggedIn: boolean;
  username: string;
} | null {
  try {
    const raw = read(localStorage, STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function storeAuth(username: string): void {
  write(
    localStorage,
    STORAGE_KEY,
    JSON.stringify({ loggedIn: true, username }),
  );
}

export function clearStoredAuth(): void {
  write(localStorage, STORAGE_KEY, null);
}

export function markDesktopManualLogout(): void {
  write(localStorage, DESKTOP_MANUAL_LOGOUT_KEY, "true");
}

export function clearDesktopManualLogout(): void {
  write(localStorage, DESKTOP_MANUAL_LOGOUT_KEY, null);
}

export function hasDesktopManualLogout(): boolean {
  return read(localStorage, DESKTOP_MANUAL_LOGOUT_KEY) === "true";
}

/** The server ended the session, so the login page can say why it shows. */
export function markSessionEnded(): void {
  write(sessionStorage, SESSION_ENDED_KEY, "1");
}

export function takeSessionEnded(): boolean {
  const ended = read(sessionStorage, SESSION_ENDED_KEY) === "1";
  write(sessionStorage, SESSION_ENDED_KEY, null);
  return ended;
}

/** Set when this tab just made an account, so the first run shows once. */
export function markFirstRun(): void {
  write(sessionStorage, FIRST_RUN_KEY, "1");
}

export function isFirstRunMarked(): boolean {
  return read(sessionStorage, FIRST_RUN_KEY) === "1";
}

export function clearFirstRun(): void {
  write(sessionStorage, FIRST_RUN_KEY, null);
}
