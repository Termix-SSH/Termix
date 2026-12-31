import Guacamole from "guacamole-common-js";
import { describe, expect, it, vi } from "vitest";
import { readText, writeText } from "@/features/remote-desktop/guacamole-text";

const TEXT = "smile 😀 é 漢";

const utf8 = (base64: string) =>
  new TextDecoder().decode(
    Uint8Array.from(atob(base64), (letter) => letter.charCodeAt(0)),
  );

describe("text to and from a session", () => {
  it("sends emoji as UTF-8 and ends the stream", () => {
    const blobs: string[] = [];
    const sendEnd = vi.fn();
    writeText({ sendBlob: (data) => blobs.push(data), sendEnd }, TEXT);
    expect(utf8(blobs.join(""))).toBe(TEXT);
    expect(sendEnd).toHaveBeenCalledOnce();
  });

  it("reads emoji, also when a character is split between parts", () => {
    const input = new Guacamole.InputStream({} as never, 1);
    const done = vi.fn();
    const chunk = vi.fn();
    readText(input, done, chunk);
    const bytes = new TextEncoder().encode(TEXT);
    for (const part of [bytes.subarray(0, 8), bytes.subarray(8)]) {
      input.onblob?.(btoa(String.fromCharCode(...part)));
    }
    input.onend?.();
    expect(done).toHaveBeenCalledExactlyOnceWith(TEXT);
    expect(chunk).toHaveBeenCalledTimes(2);
  });
});
