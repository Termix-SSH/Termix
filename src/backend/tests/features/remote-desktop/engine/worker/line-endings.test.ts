import { describe, expect, it } from "vitest";
import { normalizeLineEndings } from "../../../../../features/remote-desktop/engine/worker/line-endings.js";

describe("normalizeLineEndings", () => {
  it("follows Guacamole's modes", () => {
    expect(normalizeLineEndings("a\r\nb\rc\nd", "unix")).toBe("a\nb\nc\nd");
    expect(normalizeLineEndings("a\r\nb\nc", "windows")).toBe("a\r\nb\r\nc");
    expect(normalizeLineEndings("a\nb", "preserve")).toBe("a\nb");
  });
});
