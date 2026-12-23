import { CookieJar } from "./cookies.js";

export type SharedStore = Record<string, string>;

const MAX_STORE_BYTES = 4 * 1024 * 1024;

/** One of a site's storages, kept on the server since its page has none. */
export class PageStore {
  private values = new Map<string, string>();
  private bytes = 0;

  /** Changes from the page: a value, or null for a key it removed. */
  apply(changes: unknown): void {
    if (!changes || typeof changes !== "object" || Array.isArray(changes)) {
      return;
    }
    for (const [key, value] of Object.entries(changes)) {
      const old = this.values.get(key);
      if (old !== undefined) {
        this.values.delete(key);
        this.bytes -= key.length + old.length;
      }
      if (typeof value !== "string") continue;
      const size = key.length + value.length;
      if (this.bytes + size > MAX_STORE_BYTES) continue;
      this.values.set(key, value);
      this.bytes += size;
    }
  }

  all(): SharedStore {
    return Object.fromEntries(this.values);
  }
}

/**
 * What a browser would keep for a site, for one login of one person. It ends
 * with the ticket and never reaches another one.
 */
export interface SiteState {
  cookies: CookieJar;
  local: PageStore;
  session: PageStore;
  /** For a site that asks with HTTP basic auth. */
  login: { username: string; password: string } | null;
  /** The page shown last, which its requests name as their referrer. */
  page: string;
}

export function createSiteState(): SiteState {
  return {
    cookies: new CookieJar(),
    local: new PageStore(),
    session: new PageStore(),
    login: null,
    page: "/",
  };
}
