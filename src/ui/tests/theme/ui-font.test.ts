import { afterEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { cleanFont } from "@/theme/theme-file";
import {
  UI_FONT_KEY,
  UI_FONT_PRESETS,
  cleanFontName,
  cleanUiFont,
  getUiFont,
  setUiFont,
  uiFontStack,
  uiFontTokens,
  useUiFont,
} from "@/theme/ui-font";

afterEach(() => {
  setUiFont(null, true);
  localStorage.clear();
});

describe("cleanFontName", () => {
  it("keeps a plain name", () => {
    expect(cleanFontName("Fira Sans")).toBe("Fira Sans");
  });

  it("strips characters outside the safe set", () => {
    expect(cleanFontName('x"; } body { background: url(//e)')).toBe(
      "x body background urle",
    );
    expect(cleanFontName("A\\B<script>")).toBe("ABscript");
  });

  it("caps the length and trims the start", () => {
    expect(cleanFontName("a".repeat(200))).toHaveLength(64);
    expect(cleanFontName("  -.Fira")).toBe("Fira");
  });

  it("rejects empty and non string values", () => {
    expect(cleanFontName("")).toBeNull();
    expect(cleanFontName("{};")).toBeNull();
    expect(cleanFontName(12)).toBeNull();
  });
});

describe("cleanUiFont", () => {
  it("takes presets and custom names", () => {
    expect(cleanUiFont("inter")).toBe("inter");
    expect(cleanUiFont("custom:Fira Sans")).toBe("custom:Fira Sans");
  });

  it("sanitizes a custom name and drops an empty one", () => {
    expect(cleanUiFont("custom:Fira;}")).toBe("custom:Fira");
    expect(cleanUiFont("custom:;;;")).toBeNull();
  });

  it("reads the ids 26.12 saved", () => {
    expect(cleanUiFont("jetbrains-mono")).toBeNull();
    expect(cleanUiFont("system-sans")).toBeNull();
    expect(cleanUiFont("fira-code")).toBe("custom:Fira Code");
    expect(cleanUiFont("source-code-pro")).toBe("custom:Source Code Pro");
    expect(cleanUiFont("caskaydia-cove")).toBe(
      "custom:Caskaydia Cove Nerd Font Mono",
    );
  });

  it("ignores anything else", () => {
    expect(cleanUiFont("toString")).toBeNull();
    expect(cleanUiFont("<b>")).toBeNull();
    expect(cleanUiFont(null)).toBeNull();
  });
});

describe("uiFontStack", () => {
  it("is null for the theme's own font", () => {
    expect(uiFontStack(null)).toBeNull();
    expect(uiFontTokens(undefined)).toEqual({});
  });

  it("gives every preset a list the theme file check accepts", () => {
    for (const preset of UI_FONT_PRESETS) {
      expect(uiFontStack(preset.id)).toBe(preset.stack);
      expect(cleanFont(preset.stack)).not.toBeNull();
    }
  });

  it("quotes a custom name and falls back to the system stack", () => {
    const stack = uiFontStack("custom:Fira Sans")!;
    expect(stack.startsWith('"Fira Sans", system-ui')).toBe(true);
    expect(stack.endsWith("sans-serif")).toBe(true);
    expect(cleanFont(stack)).not.toBeNull();
  });

  it("never lets raw text into the list", () => {
    const stack = uiFontStack('custom:x"; color: red; "y')!;
    expect(stack).not.toMatch(/[;{}<>\\]/);
    expect(stack.startsWith('"x color red y"')).toBe(true);
  });

  it("sets font-ui only", () => {
    expect(Object.keys(uiFontTokens("roboto"))).toEqual(["font-ui"]);
  });
});

describe("saved font", () => {
  it("reads a 26.12 value from this browser", async () => {
    localStorage.setItem(UI_FONT_KEY, "fira-code");
    vi.resetModules();
    const mod = await import("@/theme/ui-font");
    expect(mod.getUiFont()).toBe("custom:Fira Code");
  });

  it("keeps a pick in this browser and tells hooks", () => {
    const { result } = renderHook(() => useUiFont());
    expect(result.current).toBeNull();
    act(() => setUiFont("custom:Fira Sans", true));
    expect(result.current).toBe("custom:Fira Sans");
    expect(localStorage.getItem(UI_FONT_KEY)).toBe("custom:Fira Sans");
    act(() => setUiFont(null, true));
    expect(localStorage.getItem(UI_FONT_KEY)).toBeNull();
    expect(getUiFont()).toBeNull();
  });

  it("does not store without the store flag", () => {
    setUiFont("inter");
    expect(getUiFont()).toBe("inter");
    expect(localStorage.getItem(UI_FONT_KEY)).toBeNull();
  });
});
