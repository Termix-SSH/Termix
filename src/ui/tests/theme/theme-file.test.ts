import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  cleanColor,
  cleanFont,
  cleanShadow,
  parseThemeFile,
  resolveTokens,
  sanitizeUserLook,
  serializeThemeFile,
  THEME_FILE_MAX_BYTES,
} from "@/theme/theme-file";
import { TOKENS_BY_NAME } from "@/theme/tokens";

describe("theme files", () => {
  it("read a good file and write the same back", () => {
    const text = JSON.stringify({
      format: 1,
      name: "Mine",
      author: "me",
      base: "light",
      tokens: { accent: "#FF0000", row: 32, "font-ui": "Inter, sans-serif" },
    });
    const parsed = parseThemeFile(text);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.theme.tokens).toEqual({
      accent: "#ff0000",
      row: 32,
      "font-ui": '"Inter", sans-serif',
    });
    expect(parseThemeFile(serializeThemeFile(parsed.theme))).toEqual(parsed);
  });

  it("refuse what is not a theme file", () => {
    expect(parseThemeFile("{oops")).toEqual({ ok: false, error: "not-json" });
    expect(parseThemeFile("[]")).toEqual({ ok: false, error: "not-object" });
    expect(parseThemeFile({ name: "x" })).toEqual({
      ok: false,
      error: "bad-format",
    });
    expect(parseThemeFile({ format: 2 })).toEqual({
      ok: false,
      error: "newer-format",
    });
    const huge = JSON.stringify({
      format: 1,
      name: "x",
      tokens: { a: "x".repeat(THEME_FILE_MAX_BYTES) },
    });
    expect(parseThemeFile(huge)).toEqual({ ok: false, error: "too-big" });
  });

  it("drop unknown keys and hostile values", () => {
    const parsed = parseThemeFile({
      format: 1,
      name: "evil\u0000\n</style>",
      base: "sepia",
      extra: "dropped",
      tokens: {
        content: "#000; } body { display: none } :root {",
        frame: "url(https://evil.example/a.png)",
        fg: "var(--tmx-accent)",
        "fg-dim": "expression(alert(1))",
        link: "rgb(1, 2, 3); color: red",
        hover: "red",
        "font-ui": "Inter; src: url(x)",
        "font-mono": "@import 'x'",
        "shadow-menu": "0 0 0 0 url(x)",
        row: "40px",
        control: Number.POSITIVE_INFINITY,
        sidebar: 99999999,
        "radius-card": -50,
        constructor: "#fff",
        __proto__: { content: "#fff" },
      },
    });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.theme.base).toBe("dark");
    expect(parsed.theme.name).toBe("evil</style>");
    expect(parsed.theme.tokens).toEqual({ sidebar: 420, "radius-card": 0 });
    expect(Object.keys(parsed.theme)).toEqual([
      "format",
      "name",
      "base",
      "tokens",
    ]);
    expect(parsed.dropped).toEqual(
      expect.arrayContaining(["content", "frame", "fg", "constructor", "row"]),
    );
  });

  it("read colors only as hex or rgb", () => {
    expect(cleanColor("#ABC")).toBe("#aabbcc");
    expect(cleanColor("#11223380")).toBe("#11223380");
    expect(cleanColor("rgb(255, 0, 10)")).toBe("#ff000a");
    expect(cleanColor("rgba(0,0,0,0.5)")).toBe("#00000080");
    expect(cleanColor("rgb(0 0 0 / 50%)")).toBe("#00000080");
    expect(cleanColor("rgb(300, 0, 0)")).toBeNull();
    expect(cleanColor("hsl(0, 0%, 0%)")).toBeNull();
    expect(cleanColor("red")).toBeNull();
    expect(cleanColor(12)).toBeNull();
  });

  it("read fonts only as plain family names", () => {
    expect(cleanFont("'Fira Sans', system-ui")).toBe('"Fira Sans", system-ui');
    expect(cleanFont('"Inter"')).toBe('"Inter"');
    expect(cleanFont("Inter; color: red")).toBeNull();
    expect(cleanFont("url(x)")).toBeNull();
    expect(cleanFont("var(--x)")).toBeNull();
    expect(cleanFont("a{b}")).toBeNull();
    expect(cleanFont("x".repeat(500))).toBeNull();
  });

  it("read shadows as numbers and a color", () => {
    expect(cleanShadow("0 4 16 0 #000")).toBe("0 4 16 0 #000000");
    expect(cleanShadow("0 999 999 0 #000")).toBe("0 40 80 0 #000000");
    expect(cleanShadow("none")).toBe("none");
    expect(cleanShadow("0 4px 16px #000")).toBeNull();
    expect(cleanShadow("inset 0 0 0 0 #000")).toBeNull();
  });

  it("resolve base, then density, then the theme's own changes", () => {
    const out = resolveTokens("light", "compact", {
      row: 40,
      accent: "#123456",
    });
    expect(out.content).toBe(TOKENS_BY_NAME.get("content")!.light);
    expect(out.control).toBe(24);
    expect(out.row).toBe(40);
    expect(out.accent).toBe("#123456");
  });

  it("keep a user's look only when it is clean", () => {
    expect(sanitizeUserLook({ density: "roomy" })).toEqual({
      density: "roomy",
    });
    expect(sanitizeUserLook({ density: "normal" })).toBeUndefined();
    expect(sanitizeUserLook({ density: "huge", theme: { format: 9 } })).toBe(
      undefined,
    );
  });

  it("clean the stress theme without dropping anything", () => {
    const text = fs.readFileSync(
      path.join(process.cwd(), "src/ui/theme/test-themes/stress.json"),
      "utf8",
    );
    const parsed = parseThemeFile(text);
    expect(parsed.ok && parsed.dropped).toEqual([]);
  });
});
