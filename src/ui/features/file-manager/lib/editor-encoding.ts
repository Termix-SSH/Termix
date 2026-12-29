import { base64ToBytes } from "@/lib/base64";
export type EditorEncoding = "UTF-8" | "UTF-16LE" | "UTF-16BE" | "ISO-8859-1";
export const editorEncodings: EditorEncoding[] = [
  "UTF-8",
  "UTF-16LE",
  "UTF-16BE",
  "ISO-8859-1",
];

export function detectEncoding(bytes: Uint8Array): EditorEncoding {
  if (bytes[0] === 255 && bytes[1] === 254) return "UTF-16LE";
  if (bytes[0] === 254 && bytes[1] === 255) return "UTF-16BE";
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return "UTF-8";
  } catch {
    return "ISO-8859-1";
  }
}

function binaryString(bytes: Uint8Array) {
  const parts: string[] = [];
  for (let index = 0; index < bytes.length; index += 8192) {
    parts.push(String.fromCharCode(...bytes.subarray(index, index + 8192)));
  }
  return parts.join("");
}

export function editorBytes(content: string, transport?: string) {
  return transport === "base64"
    ? base64ToBytes(content)
    : new TextEncoder().encode(content);
}

/** The picture, sound, PDF and archive previews read base64. */
export function previewContent(content: string, transport?: string) {
  return transport === "base64"
    ? content
    : btoa(binaryString(editorBytes(content, transport)));
}

export function decodeEditorText(bytes: Uint8Array, encoding: EditorEncoding) {
  if (encoding === "ISO-8859-1") return binaryString(bytes);
  return new TextDecoder(encoding, { fatal: true, ignoreBOM: true }).decode(
    bytes,
  );
}

export function encodeEditorText(text: string, encoding: EditorEncoding) {
  if (encoding === "UTF-8") return { content: text, encoding: "utf8" as const };
  if (encoding === "ISO-8859-1")
    return { content: btoa(text), encoding: "base64" as const };
  const bytes = new Uint8Array(text.length * 2);
  const view = new DataView(bytes.buffer);
  for (let index = 0; index < text.length; index++)
    view.setUint16(index * 2, text.charCodeAt(index), encoding === "UTF-16LE");
  return { content: btoa(binaryString(bytes)), encoding: "base64" as const };
}

/**
 * The editor hands text back with plain line ends. A file that had Windows
 * ones all through keeps them.
 */
export function keepLineEnds(text: string, original: string) {
  const windows = original.includes("\r\n") && !/(^|[^\r])\n/.test(original);
  return windows ? text.replace(/\r?\n/g, "\r\n") : text;
}
