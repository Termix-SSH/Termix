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
 * false a self closing or unclosed element is returned with no inner text.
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
  if (src[tagEnd - 1] === "/" && !needClose) {
    return { tag, inner: "", end: tagEnd + 1 };
  }
  const close = new RegExp(`</${name}\\s*>`, "gi");
  close.lastIndex = tagEnd + 1;
  const done = close.exec(src);
  if (!done) {
    return needClose ? null : { tag, inner: "", end: tagEnd + 1 };
  }
  return {
    tag,
    inner: src.slice(tagEnd + 1, done.index),
    end: done.index + done[0].length,
  };
}

function text(src: string, name: string): string | null {
  const found = nextElement(src, name, 0);
  if (!found) return null;
  const inner = found.inner.trim();
  if (inner.startsWith("<![CDATA[") && inner.endsWith("]]>")) {
    return inner.slice(9, -3).trim();
  }
  return inner;
}

function linkHref(src: string): string | null {
  let at = 0;
  for (;;) {
    const link = nextElement(src, "link", at, false);
    if (!link) return null;
    const href = /\shref="([^"]+)"/i.exec(link.tag);
    if (href) return href[1];
    at = link.end;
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

export function parseFeed(xml: string): FeedItem[] {
  const items = each(xml, "item", (src) => ({
    title: text(src, "title") ?? "(no title)",
    // Self closing <link rel="alternate" href="..." /> first, BBC style.
    link: linkHref(src) ?? text(src, "link") ?? "",
    pubDate: text(src, "pubDate") ?? text(src, "updated"),
    description: text(src, "description") ?? text(src, "summary"),
  }));
  if (items.length > 0) return items;
  return each(xml, "entry", (src) => ({
    title: text(src, "title") ?? "(no title)",
    link: linkHref(src) ?? "",
    pubDate: text(src, "published") ?? text(src, "updated"),
    description: text(src, "summary") ?? text(src, "content"),
  }));
}
