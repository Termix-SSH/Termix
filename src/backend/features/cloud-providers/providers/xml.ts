import { cloudError } from "./http.js";

export interface XmlNode {
  name: string;
  text: string;
  children: XmlNode[];
}

const TOKEN =
  /<(\/?)([A-Za-z0-9_:.-]+)(?![A-Za-z0-9_:.-])([^<>]*?)(\/?)>|([^<]+)/g;
const NAMED: Record<string, string> = {
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  amp: "&",
};

function unescape(value: string): string {
  return value.replace(
    /&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|(lt|gt|quot|apos|amp));/gi,
    (all, decimal?: string, hex?: string, name?: string) => {
      if (name) return NAMED[name.toLowerCase()];
      const code = decimal ? Number(decimal) : parseInt(hex!, 16);
      return code <= 0x10ffff ? String.fromCodePoint(code) : all;
    },
  );
}

/** A small XML reader for the AWS query API. No attributes, no mixed content. */
export function parseXml(source: string): XmlNode {
  const root: XmlNode = { name: "#root", text: "", children: [] };
  const stack: XmlNode[] = [root];
  for (const match of source.matchAll(TOKEN)) {
    const [, closing, name, , selfClosing, text] = match;
    const top = stack[stack.length - 1];
    if (text !== undefined) {
      if (text.trim()) top.text += unescape(text.trim());
    } else if (closing) {
      if (top.name !== name) throw cloudError("badAnswer");
      stack.pop();
    } else {
      const node: XmlNode = { name, text: "", children: [] };
      top.children.push(node);
      if (!selfClosing) stack.push(node);
    }
  }
  // Cut off, so there may have been more machines.
  if (stack.length !== 1 || !root.children[0]) throw cloudError("badAnswer");
  return root.children[0];
}

export function child(node: XmlNode | undefined, name: string) {
  return node?.children.find((c) => c.name === name);
}

export function childText(node: XmlNode | undefined, name: string) {
  return child(node, name)?.text || undefined;
}

/** The items of a `<fooSet><item>...</item></fooSet>` list. */
export function items(node: XmlNode | undefined, name: string): XmlNode[] {
  return child(node, name)?.children.filter((c) => c.name === "item") ?? [];
}
