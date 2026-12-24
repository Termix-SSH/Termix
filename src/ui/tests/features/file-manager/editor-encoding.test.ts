import { expect, it } from "vitest";
import {
  editorBytes,
  detectEncoding,
  decodeEditorText,
  encodeEditorText,
  keepLineEnds,
} from "@/features/file-manager/lib/editor-encoding";

it.each([
  ["UTF-8", [239, 187, 191, 195, 169]],
  ["UTF-16LE", [255, 254, 233, 0]],
  ["UTF-16BE", [254, 255, 0, 233]],
  ["ISO-8859-1", [233, 128, 0]],
] as const)("preserves original %s bytes on save", (encoding, values) => {
  const bytes = Uint8Array.from(values);
  expect(detectEncoding(bytes)).toBe(encoding);
  const encoded = encodeEditorText(decodeEditorText(bytes, encoding), encoding);
  expect(Array.from(editorBytes(encoded.content, encoded.encoding))).toEqual(
    values,
  );
});
it("refuses to replace invalid sequences or lose non-Latin characters", () => {
  expect(() => decodeEditorText(Uint8Array.of(255), "UTF-8")).toThrow();
  expect(() => encodeEditorText("日本", "ISO-8859-1")).toThrow();
});

it("keeps Windows line ends, and only where the whole file had them", () => {
  expect(keepLineEnds("a\nb\n", "a\r\n")).toBe("a\r\nb\r\n");
  expect(keepLineEnds("a\nb\n", "a\n")).toBe("a\nb\n");
  expect(keepLineEnds("a\nb\n", "a\r\nb\n")).toBe("a\nb\n");
  expect(keepLineEnds("a\nb", "\na\r\n")).toBe("a\nb");
});
