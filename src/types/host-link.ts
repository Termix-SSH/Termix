/**
 * A link or QR code that opens the add host form filled in. It carries no
 * password and no key, only what is listed here, and the data sits in the
 * fragment so it never reaches a server log.
 *
 *   termix://add-host#v=1&name=..&address=..&port=..&protocol=..&user=..&tag=..
 *   https://<server>[/base]/#add-host&v=1&name=..&address=..
 *
 * `tag` repeats. `name`, `port`, `user` and `tag` may be left out. `protocol`
 * is "ssh" or a host protocol id such as "rdp". A reader ignores keys it does
 * not know and refuses a version it does not know.
 */

export interface HostLink {
  name: string;
  address: string;
  port?: number;
  protocol: string;
  username: string;
  tags: string[];
}

export const MAX_HOST_LINK = 2000;
const MAX_NAME = 100;
const MAX_ADDRESS = 255;
const MAX_USER = 255;
const MAX_TAGS = 20;
const MAX_TAG = 50;

const WEB_MARK = "add-host&";
const APP_PREFIX = "termix://add-host";

// eslint-disable-next-line no-control-regex
const CONTROL =
  /[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/;
// Host names and IPv4 or IPv6 addresses, with an optional zone.
const ADDRESS = /^[\p{L}\p{N}._:%[\]-]+$/u;
const PROTOCOL = /^[a-z0-9-]{1,32}$/;

function data(link: HostLink): string {
  const params = new URLSearchParams({ v: "1" });
  if (link.name) params.set("name", link.name.slice(0, MAX_NAME));
  params.set("address", link.address);
  if (link.port) params.set("port", String(link.port));
  params.set("protocol", link.protocol);
  if (link.username) params.set("user", link.username);
  for (const tag of link.tags.slice(0, MAX_TAGS)) {
    params.append("tag", tag.slice(0, MAX_TAG));
  }
  return params.toString();
}

export function appHostLink(link: HostLink): string {
  return `${APP_PREFIX}#${data(link)}`;
}

/** The same link on the user's own server, for a browser. */
export function webHostLink(serverUrl: string, link: HostLink): string {
  const base = serverUrl.replace(/[#?].*$/, "").replace(/\/+$/, "");
  return `${base}/#${WEB_MARK}${data(link)}`;
}

const text = (value: string | null, max: number): string | null => {
  const clean = (value ?? "").trim();
  return clean.length > max || CONTROL.test(clean) ? null : clean;
};

/**
 * Reads a link or a bare page fragment. Anything can send one, so everything
 * is checked; null when it is not a link this can use.
 */
export function parseHostLink(raw: string): HostLink | null {
  if (typeof raw !== "string" || raw.length > MAX_HOST_LINK) return null;
  const hash = raw.indexOf("#");
  if (hash === -1) return null;
  const before = raw.slice(0, hash);
  let fragment = raw.slice(hash + 1);
  if (fragment.startsWith(WEB_MARK)) {
    fragment = fragment.slice(WEB_MARK.length);
  } else if (before.replace(/\/$/, "") !== APP_PREFIX) {
    return null;
  }
  const params = new URLSearchParams(fragment);
  if (params.get("v") !== "1") return null;

  const address = text(params.get("address"), MAX_ADDRESS);
  const name = text(params.get("name"), MAX_NAME);
  const username = text(params.get("user"), MAX_USER);
  const protocol = params.get("protocol") ?? "ssh";
  if (!address || !ADDRESS.test(address)) return null;
  if (name === null || username === null || !PROTOCOL.test(protocol)) {
    return null;
  }

  const portText = params.get("port");
  const port = portText === null ? undefined : Number(portText);
  if (
    port !== undefined &&
    (!Number.isInteger(port) || port < 1 || port > 65535)
  ) {
    return null;
  }

  const tags: string[] = [];
  for (const value of params.getAll("tag").slice(0, MAX_TAGS)) {
    const tag = text(value, MAX_TAG);
    if (tag && !tags.includes(tag)) tags.push(tag);
  }
  return { name, address, port, protocol, username, tags };
}
