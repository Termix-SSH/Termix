/**
 * RSS and Atom reading for the feed widget. Feeds come from any address a
 * user types, so every search moves forward through the text once and a feed
 * with unclosed elements cannot make it slow.
 */

export interface FeedItem {
  title: string;
  link: string;
  pubDate: string | null;
  description: string | null;
}

const MAX_ITEMS = 50;
/** Longest open tag read for attributes, like a link with an href. */
const MAX_TAG_CHARS = 4096;
/** A description is a short teaser in the widget, not the whole article. */
const MAX_DESCRIPTION_CHARS = 500;

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ndash: "\u2013",
  mdash: "\u2014",
  hellip: "\u2026",
  lsquo: "\u2018",
  rsquo: "\u2019",
  ldquo: "\u201c",
  rdquo: "\u201d",
  laquo: "\u00ab",
  raquo: "\u00bb",
  middot: "\u00b7",
  copy: "\u00a9",
  reg: "\u00ae",
  trade: "\u2122",
  euro: "\u20ac",
  pound: "\u00a3",
  deg: "\u00b0",
};

function decodeEntities(value: string): string {
  return value.replace(
    /&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,8});/gi,
    (whole, name: string) => {
      if (name[0] !== "#") return ENTITIES[name.toLowerCase()] ?? whole;
      const hex = name[1] === "x" || name[1] === "X";
      const code = parseInt(name.slice(hex ? 2 : 1), hex ? 16 : 10);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    },
  );
}

interface Element {
  /** The open tag without its angle brackets. */
  tag: string;
  inner: string;
  end: number;
}

function openTag(name: string): RegExp {
  return new RegExp(`<${name}(?=[\\s>/])`, "gi");
}

/**
 * The next element with this name from `from`, or null. With `needClose`
 * false only its open tag is read, and the inner text stays empty.
 */
function nextElement(
  src: string,
  name: string,
  from: number,
  needClose = true,
): Element | null {
  const open = openTag(name);
  open.lastIndex = from;
  const start = open.exec(src);
  if (!start) return null;
  const tagEnd = src.indexOf(">", start.index);
  if (tagEnd < 0) return null;
  const tag = src.slice(
    start.index + 1,
    Math.min(tagEnd, start.index + MAX_TAG_CHARS),
  );
  if (!needClose) return { tag, inner: "", end: tagEnd + 1 };
  const close = new RegExp(`</${name}\\s*>`, "gi");
  close.lastIndex = tagEnd + 1;
  const done = close.exec(src);
  if (!done) return null;
  return {
    tag,
    inner: src.slice(tagEnd + 1, done.index),
    end: done.index + done[0].length,
  };
}

/** An element's content, with the XML escaping undone. */
function text(src: string, name: string): string | null {
  const found = nextElement(src, name, 0);
  if (!found) return null;
  const inner = found.inner.trim();
  if (inner.startsWith("<![CDATA[") && inner.endsWith("]]>")) {
    return inner.slice(9, -3).trim();
  }
  return decodeEntities(inner);
}

function title(src: string): string {
  return decodeEntities(text(src, "title") ?? "") || "(no title)";
}

/** Feed HTML as plain text. The widget never gets markup. */
function plainText(html: string | null): string | null {
  if (html === null) return null;
  const bare = html.replace(/<[^<>]*>/g, " ");
  const plain = decodeEntities(bare).replace(/\s+/g, " ").trim();
  return plain.slice(0, MAX_DESCRIPTION_CHARS);
}

/** The entry's own page: the first link that is not about something else. */
function linkHref(src: string): string | null {
  let first: string | null = null;
  let at = 0;
  for (;;) {
    const link = nextElement(src, "link", at, false);
    if (!link) return first;
    const href = /\shref=(?:"([^"]+)"|'([^']+)')/i.exec(link.tag);
    if (href) {
      const value = decodeEntities(href[1] ?? href[2]);
      const rel = /\srel=["']([^"']*)["']/i.exec(link.tag)?.[1];
      if (!rel || rel === "alternate") return value;
      first ??= value;
    }
    at = link.end;
  }
}

/** Only web addresses, with a relative one read against the feed's own. */
function webLink(href: string | null, feedUrl: string | undefined): string {
  if (!href) return "";
  try {
    const url = new URL(href, feedUrl);
    return url.protocol === "http:" || url.protocol === "https:"
      ? url.href
      : "";
  } catch {
    return "";
  }
}

function each(xml: string, name: string, read: (src: string) => FeedItem) {
  const items: FeedItem[] = [];
  let at = 0;
  while (items.length < MAX_ITEMS) {
    const found = nextElement(xml, name, at);
    if (!found) break;
    items.push(read(found.inner));
    at = found.end;
  }
  return items;
}

export function parseFeed(xml: string, feedUrl?: string): FeedItem[] {
  const items = each(xml, "item", (src) => ({
    title: title(src),
    // Self closing <link rel="alternate" href="..." /> first, BBC style.
    link: webLink(linkHref(src) ?? text(src, "link"), feedUrl),
    pubDate: text(src, "pubDate") ?? text(src, "updated"),
    description: plainText(text(src, "description") ?? text(src, "summary")),
  }));
  if (items.length > 0) return items;
  return each(xml, "entry", (src) => ({
    title: title(src),
    link: webLink(linkHref(src), feedUrl),
    pubDate: text(src, "published") ?? text(src, "updated"),
    description: plainText(text(src, "summary") ?? text(src, "content")),
  }));
}
