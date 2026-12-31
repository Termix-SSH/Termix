/** Small values kept in the browser. Storage can be full, blocked or damaged, which never breaks the page. */

export function saveLocal(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // The value lasts for this visit only.
  }
}

export function saveLocalJson(key: string, value: unknown): void {
  saveLocal(key, JSON.stringify(value));
}

export function readLocal(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** What was saved, unchecked, or null when there is nothing readable. */
export function readLocalJson(key: string): unknown {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null");
  } catch {
    return null;
  }
}
