import { checkEntries, RemoteStopError } from "./limits.js";
import { trimEnd } from "../trim.js";
import type { DavEntry } from "./webdav-client.js";

/** A path or date in a listing, and the longest tag. */
const MAX_FIELD_CHARS = 64 * 1024;

function decode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

function xmlText(value: string): string {
  return value
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

const NAME = /^(\/?)(?:[\w-]+:)?([\w-]+)/;
const READ_TEXT = new Set(["href", "getcontentlength", "getlastmodified"]);

/**
 * Reads a PROPFIND multistatus answer in one pass over its tags as it comes
 * in, so a hostile server cannot make it slow or fill the memory.
 */
export class MultistatusReader {
  readonly entries: DavEntry[] = [];
  private rest = "";
  private current: { text: Map<string, string>; collection: boolean } | null =
    null;
  private reading: { name: string; text: string } | null = null;

  constructor(private readonly basePath: string) {}

  feed(chunk: string): void {
    const xml = this.rest + chunk;
    let at = 0;
    for (;;) {
      const open = xml.indexOf("<", at);
      const text = xml.slice(at, open < 0 ? undefined : open);
      if (this.reading) this.reading.text += text;
      at = open < 0 ? xml.length : open;
      if ((this.reading?.text.length ?? 0) > MAX_FIELD_CHARS) throw badDav();
      if (open < 0) break;
      const close = xml.indexOf(">", open + 1);
      if (close < 0) break;
      this.tag(
        xml.slice(open + 1, Math.min(close, open + 200)),
        xml[close - 1],
      );
      at = close + 1;
    }
    this.rest = xml.slice(at);
    if (this.rest.length > MAX_FIELD_CHARS) throw badDav();
  }

  private tag(tag: string, last: string): void {
    const found = NAME.exec(tag);
    if (!found) return;
    const ending = found[1] === "/";
    const name = found[2].toLowerCase();
    if (name === "response") {
      if (!ending) this.current = { text: new Map(), collection: false };
      else if (this.current) {
        const { text, collection } = this.current;
        const entry = toEntry(text, collection, this.basePath);
        if (entry) this.entries.push(entry);
        checkEntries(this.entries.length);
        this.current = null;
      }
      this.reading = null;
      return;
    }
    if (!this.current) return;
    if (ending) {
      if (this.reading?.name === name) {
        this.current.text.set(name, xmlText(this.reading.text.trim()));
        this.reading = null;
      }
    } else if (name === "collection") {
      this.current.collection = true;
    } else if (
      READ_TEXT.has(name) &&
      !this.current.text.has(name) &&
      last !== "/"
    ) {
      this.reading = { name, text: "" };
    }
  }
}

function badDav(): RemoteStopError {
  return new RemoteStopError(
    "The WebDAV server sent an answer that makes no sense, so it was not read",
  );
}

export function parseMultistatus(xml: string, basePath: string): DavEntry[] {
  const reader = new MultistatusReader(basePath);
  reader.feed(xml);
  return reader.entries;
}

function toEntry(
  text: Map<string, string>,
  isDirectory: boolean,
  basePath: string,
): DavEntry | null {
  const href = text.get("href");
  if (!href) return null;
  let path = decode(href.replace(/^https?:\/\/[^/]+/i, ""));
  if (basePath && path.startsWith(basePath)) path = path.slice(basePath.length);
  if (!path.startsWith("/")) path = `/${path}`;
  if (path.length > 1) path = trimEnd(path) || "/";
  const length = Number(text.get("getcontentlength") || Number.NaN);
  const modified = text.get("getlastmodified");
  const date = modified ? new Date(modified) : null;
  return {
    path,
    isDirectory,
    size:
      !isDirectory && Number.isSafeInteger(length) && length >= 0
        ? length
        : undefined,
    modified: date && !Number.isNaN(date.getTime()) ? date : null,
  };
}
