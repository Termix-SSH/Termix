/**
 * The cookies of one proxied site, kept on the server for one login. The
 * browser never gets them: a sandboxed page has no cookies, and Termix's own
 * address must not collect them either. Only one server answers the site, so
 * a Domain is ignored.
 */

const MAX_COOKIES = 200;
const MAX_COOKIE_BYTES = 8 * 1024;

interface Cookie {
  name: string;
  value: string;
  path: string;
  httpOnly: boolean;
  expiresAt: number | null;
}

/** Where a cookie without a Path counts, from RFC 6265. */
function defaultPath(path: string): string {
  const at = path.lastIndexOf("/");
  return at <= 0 ? "/" : path.slice(0, at);
}

function covers(cookiePath: string, path: string): boolean {
  if (cookiePath === path) return true;
  if (!path.startsWith(cookiePath)) return false;
  return cookiePath.endsWith("/") || path[cookiePath.length] === "/";
}

function parse(line: string, path: string, now: number): Cookie | null {
  if (line.length > MAX_COOKIE_BYTES) return null;
  const [pair, ...attributes] = line.split(";");
  const at = pair.indexOf("=");
  const name = pair.slice(0, Math.max(at, 0)).trim();
  const value = pair.slice(at + 1).trim();
  // It goes back out in a header.
  if (!name || /[^\t\x20-\x7e\x80-\xff]/.test(name + value)) return null;
  const cookie: Cookie = {
    name,
    value,
    path: defaultPath(path),
    httpOnly: false,
    expiresAt: null,
  };
  let maxAge: number | null = null;
  for (const attribute of attributes) {
    const [key, ...rest] = attribute.split("=");
    const text = rest.join("=").trim();
    switch (key.trim().toLowerCase()) {
      case "path":
        if (text.startsWith("/")) cookie.path = text;
        break;
      case "httponly":
        cookie.httpOnly = true;
        break;
      case "expires": {
        const time = Date.parse(text);
        if (!Number.isNaN(time)) cookie.expiresAt = time;
        break;
      }
      case "max-age":
        if (/^-?\d+$/.test(text)) maxAge = Number(text);
        break;
    }
  }
  if (maxAge !== null) cookie.expiresAt = now + maxAge * 1000;
  return cookie;
}

export class CookieJar {
  private cookies = new Map<string, Cookie>();

  constructor(private now: () => number = Date.now) {}

  private put(cookie: Cookie, fromPage: boolean): void {
    const key = `${cookie.name};${cookie.path}`;
    if (fromPage && this.cookies.get(key)?.httpOnly) return;
    this.cookies.delete(key);
    if (cookie.expiresAt !== null && cookie.expiresAt <= this.now()) return;
    this.cookies.set(key, cookie);
    if (this.cookies.size > MAX_COOKIES) {
      this.cookies.delete(this.cookies.keys().next().value as string);
    }
  }

  /** Set-Cookie lines the server sent for a path. */
  store(lines: string[] | undefined, path: string): boolean {
    for (const line of lines ?? []) {
      const cookie = parse(line, path, this.now());
      if (cookie) this.put(cookie, false);
    }
    return !!lines?.length;
  }

  /** What the page set with document.cookie. It can't touch an HttpOnly one. */
  setFromPage(line: string, path: string): void {
    const cookie = parse(line, path, this.now());
    if (cookie && !cookie.httpOnly) this.put(cookie, true);
  }

  private matching(path: string): Cookie[] {
    const found: Cookie[] = [];
    for (const [key, cookie] of this.cookies) {
      if (cookie.expiresAt !== null && cookie.expiresAt <= this.now()) {
        this.cookies.delete(key);
      } else if (covers(cookie.path, path)) {
        found.push(cookie);
      }
    }
    return found.sort((a, b) => b.path.length - a.path.length);
  }

  /** The Cookie header for a path, empty without any. */
  header(path: string): string {
    return this.text(this.matching(path));
  }

  /** What document.cookie reads there. */
  visible(path: string): string {
    return this.text(this.matching(path).filter((cookie) => !cookie.httpOnly));
  }

  private text(cookies: Cookie[]): string {
    return cookies.map(({ name, value }) => `${name}=${value}`).join("; ");
  }
}
