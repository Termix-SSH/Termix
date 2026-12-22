/**
 * Makes a site written for the root of its own address work under a ticket
 * path: an address that starts with "/" gets the ticket's prefix. Text is
 * latin1, so every byte that is not touched stays as it was.
 */

/** Attributes that hold one address. */
const URL_ATTRIBUTES =
  /(\s(?:src|href|action|formaction|poster|data|background|ping)\s*=\s*["']?)\/(?!\/)/gi;
const SRCSET = /(\s(?:srcset|imagesrcset)\s*=\s*)("[^"]*"|'[^']*')/gi;

const withPrefix = (prefix: string) => (_match: string, before: string) =>
  `${before}${prefix}/`;

export function rewriteCss(css: string, prefix: string): string {
  return css
    .replace(/(url\(\s*["']?)\/(?!\/)/gi, withPrefix(prefix))
    .replace(/(@import\s+["'])\/(?!\/)/gi, withPrefix(prefix));
}

/**
 * A script can't be given another location, so the plain ways to leave the
 * page go through the page script's __termixAt, which knows the prefix.
 */
export function rewriteJs(js: string): string {
  return js
    .replace(
      /(?<![\w$.])(?:(?:window|document|self|globalThis)\.)?location(?=\.(?:href\s*=(?![=>])|(?:assign|replace|reload)\s*\())/g,
      "__termixAt",
    )
    .replace(
      /(?<![\w$.])(?:window|document|self|globalThis)\.location(?=\s*=(?![=>]))/g,
      "__termixAt.href",
    );
}

function rewriteTag(tag: string, prefix: string): string {
  let out = tag
    .replace(URL_ATTRIBUTES, withPrefix(prefix))
    .replace(SRCSET, (_match, before: string, value: string) => {
      const list = value.replace(/((?:^["']|,)\s*)\/(?!\/)/g, `$1${prefix}/`);
      return before + list;
    });
  if (/^<meta\b/i.test(out) && /refresh/i.test(out)) {
    out = out.replace(/(url\s*=\s*["']?)\/(?!\/)/i, withPrefix(prefix));
  }
  if (/url\(/i.test(out)) out = rewriteCss(out, prefix);
  if (/\son\w+\s*=/i.test(out)) out = rewriteJs(out);
  // The files may be changed on the way, so their checksum no longer fits.
  return out.replace(/\sintegrity\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "");
}

export interface HtmlOptions {
  prefix: string;
  /** Put in front of everything else the page loads. */
  head: string;
  /** The page's own address, for a page that names no base. */
  base: string;
}

export function escapeAttribute(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;");
}

/** Where a tag ends, past its quoted values, or -1 when it never does. */
function tagEnd(html: string, from: number): number {
  let quote = "";
  let afterEquals = false;
  for (let at = from; at < html.length; at += 1) {
    const char = html[at];
    if (quote) {
      if (char === quote) quote = "";
    } else if (char === ">") {
      return at + 1;
    } else if (afterEquals && (char === '"' || char === "'")) {
      quote = char;
      afterEquals = false;
    } else if (!/\s/.test(char)) {
      afterEquals = char === "=";
    }
  }
  return -1;
}

const TAG_NAME = /[a-z][^\s/>]*/iy;
/** Scripts that hold data, not code. */
const DATA_SCRIPT = /\stype\s*=\s*["']?application\/(?:ld\+)?json/i;
const IMPORT_MAP = /\stype\s*=\s*["']?importmap/i;

const under = (prefix: string, address: string) =>
  /^\/(?!\/)/.test(address) ? prefix + address : address;

/**
 * Scripts import by address too, so the map sends those through the ticket.
 * Not every browser takes a second map, so a page's own gets these added. The
 * longer key keeps what is under the ticket already as it is.
 */
export function importMap(prefix: string, own = ""): string {
  let map: Record<string, unknown> = {};
  try {
    const parsed: unknown = own ? JSON.parse(own) : {};
    if (parsed && typeof parsed === "object") map = { ...parsed };
  } catch {
    return own;
  }
  const addresses = (value: unknown) =>
    Object.entries(value && typeof value === "object" ? value : {}).map(
      ([key, address]) => [
        key,
        typeof address === "string" ? under(prefix, address) : address,
      ],
    );
  const imports = {
    "/": `${prefix}/`,
    [`${prefix}/`]: `${prefix}/`,
    ...Object.fromEntries(addresses(map.imports)),
  };
  const scopes = Object.entries((map.scopes as object | undefined) ?? {}).map(
    ([scope, value]) => [
      under(prefix, scope),
      Object.fromEntries(addresses(value)),
    ],
  );
  return JSON.stringify({
    ...map,
    imports,
    ...(scopes.length ? { scopes: Object.fromEntries(scopes) } : {}),
  }).replace(/</g, "\\u003c");
}

/**
 * Reads the page once from start to end, so a page made to be slow can't hold
 * up the server.
 */
export function rewriteHtml(html: string, options: HtmlOptions): string {
  const { prefix } = options;
  const out: string[] = [];
  // Where the head goes: after <head>, else <html>, else the doctype, since in
  // front of that the page would be shown in quirks mode.
  let slot = 0;
  let rank = 0;
  const place = (value: number) => {
    if (value <= rank) return;
    rank = value;
    slot = out.length;
  };
  let hasBase = false;
  let hasMap = false;
  let at = 0;

  while (at < html.length) {
    const start = html.indexOf("<", at);
    if (start < 0) break;
    out.push(html.slice(at, start));
    at = start;
    if (html.startsWith("<!--", start)) {
      const end = html.indexOf("-->", start + 4);
      if (end < 0) break;
      out.push(html.slice(start, end + 3));
      at = end + 3;
      continue;
    }
    if (html[start + 1] === "!") {
      const end = html.indexOf(">", start);
      if (end < 0) break;
      out.push(html.slice(start, end + 1));
      at = end + 1;
      place(1);
      continue;
    }
    TAG_NAME.lastIndex = start + 1;
    const name = TAG_NAME.exec(html)?.[0].toLowerCase();
    if (!name) {
      out.push("<");
      at = start + 1;
      continue;
    }
    const end = tagEnd(html, start + 1 + name.length);
    if (end < 0) break;
    const tag = rewriteTag(html.slice(start, end), prefix);
    out.push(tag);
    at = end;
    if (name === "html") place(2);
    else if (name === "head") place(3);
    else if (name === "base" && /\shref/i.test(tag)) hasBase = true;
    else if (name === "script" || name === "style") {
      const close = new RegExp(`</${name}`, "gi");
      close.lastIndex = end;
      const until = close.exec(html)?.index ?? html.length;
      const content = html.slice(end, until);
      if (name === "style") out.push(rewriteCss(content, prefix));
      else if (IMPORT_MAP.test(tag)) {
        out.push(importMap(prefix, content));
        hasMap = true;
      } else out.push(DATA_SCRIPT.test(tag) ? content : rewriteJs(content));
      at = until;
    }
  }
  out.push(html.slice(at));

  const base = `<base data-termix href="${escapeAttribute(options.base)}">`;
  const map = `<script type="importmap">${importMap(prefix)}</script>`;
  out.splice(
    slot,
    0,
    options.head + (hasMap ? "" : map) + (hasBase ? "" : base),
  );
  return out.join("");
}
