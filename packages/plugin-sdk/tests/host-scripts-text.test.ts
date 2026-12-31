import { describe, expect, it } from "vitest";
import {
  HostScriptError,
  parseKeys,
  scrub,
  shellQuote,
  toBase64,
  utf8Decode,
  utf8Encode,
} from "../src/host-scripts/index.js";

describe("host script text helpers", () => {
  it("carries a status and extra fields on errors", () => {
    const plain = new HostScriptError("bad");
    expect(plain.name).toBe("HostScriptError");
    expect(plain.status).toBe(400);
    expect(plain.extra).toEqual({});
    const custom = new HostScriptError("gone", 404, { id: 1 });
    expect([custom.status, custom.extra]).toEqual([404, { id: 1 }]);
  });

  it("quotes for a POSIX shell", () => {
    expect(shellQuote("a b")).toBe("'a b'");
    expect(shellQuote("it's")).toBe("'it'\\''s'");
  });

  it("encodes UTF-8 the same way TextEncoder does", () => {
    for (const text of ["plain", "é", "€ 20", "𝄞 clef", ""]) {
      expect([...utf8Encode(text)]).toEqual([
        ...new TextEncoder().encode(text),
      ]);
    }
  });

  it("decodes UTF-8 and replaces bad sequences", () => {
    const text = "a é € 𝄞";
    expect(utf8Decode(new TextEncoder().encode(text))).toBe(text);
    // Lone continuation byte, overlong form, cut off sequence, surrogate.
    expect(utf8Decode([0x80])).toBe("�");
    expect(utf8Decode([0xc0, 0xaf])).toBe("��");
    expect(utf8Decode([0xe2, 0x82])).toBe("�");
    expect(utf8Decode([0xe0, 0x80, 0x80])).toBe("�");
    expect(utf8Decode([0xed, 0xa0, 0x80])).toBe("�");
    expect(utf8Decode([0xf4, 0x90, 0x80, 0x80])).toBe("�");
    expect(utf8Decode([0xe2, 0x41])).toBe("�A");
  });

  it("makes base64 of the UTF-8 bytes", () => {
    for (const text of ["", "a", "ab", "abc", "héllo wörld €"]) {
      expect(toBase64(text)).toBe(Buffer.from(text, "utf8").toString("base64"));
    }
  });

  it("reads key=value lines", () => {
    expect(parseKeys(" a = 1\nb=x=y\nnoequals\n=skip\n")).toEqual({
      a: "1",
      b: "x=y",
    });
  });

  it("trims and shortens output", () => {
    expect(scrub("  hi  ")).toBe("hi");
    expect(scrub("x".repeat(700))).toHaveLength(600);
    expect(scrub("abcdef", 3)).toBe("abc");
  });
});
