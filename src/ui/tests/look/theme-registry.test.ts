import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import en from "@/locales/en.json";
import type { LookResponse } from "@/api/look-api";
import {
  BUILTIN_THEMES,
  OLD_THEME_MODES,
  OWN_THEME,
  effectiveThemeId,
  getTheme,
  listThemes,
  resolveTheme,
  themeLabel,
} from "@/look/theme-registry";
import { applyLook, lookVariables, readCachedLook } from "@/theme/apply";
import type { ThemeFile } from "@/theme/theme-file";

const ROOT = path.resolve(import.meta.dirname, "../../../..");

function lookup(key: string): unknown {
  return key
    .split(".")
    .reduce<unknown>(
      (node, part) => (node as Record<string, unknown> | undefined)?.[part],
      en,
    );
}

const own: ThemeFile = {
  format: 1,
  name: "Mine",
  base: "light",
  tokens: { accent: "#ff0000" },
};

const look: LookResponse = {
  themeId: null,
  defaults: { theme: null },
  own,
  themes: [
    {
      id: "server-blue",
      theme: { format: 1, name: "Blue", base: "dark", tokens: { row: 40 } },
    },
  ],
};

describe("theme registry", () => {
  afterEach(() => {
    document.documentElement.removeAttribute("style");
    document.documentElement.className = "";
    localStorage.clear();
  });

  it("builds in only Dark and Light", () => {
    expect(BUILTIN_THEMES.map((theme) => theme.id)).toEqual(["dark", "light"]);
    expect(listThemes(null)).toHaveLength(2);
  });

  it("has an English label for each built in theme", () => {
    for (const theme of BUILTIN_THEMES) {
      expect(typeof lookup(theme.label)).toBe("string");
    }
  });

  it("lists the user's own theme and the server's themes after them", () => {
    const ids = listThemes(look).map((theme) => theme.id);
    expect(ids).toEqual(["dark", "light", OWN_THEME, "server-blue"]);
    const t = ((key: string) => key) as never;
    expect(themeLabel(getTheme("server-blue", look)!, t)).toBe("Blue");
    expect(getTheme(OWN_THEME, look)!.swatch.accent).toBe("#ff0000");
  });

  it("turns an old theme into Dark or Light, whichever it was", () => {
    expect(effectiveThemeId("dracula", null)).toBe("dark");
    expect(effectiveThemeId("high-contrast-light", null)).toBe("light");
    expect(effectiveThemeId("colorblind-light", null)).toBe("light");
    expect(Object.keys(OLD_THEME_MODES)).toHaveLength(11);
  });

  it("falls back to System when a theme is gone", () => {
    expect(effectiveThemeId("server-gone", look)).toBe("system");
    expect(effectiveThemeId(OWN_THEME, null)).toBe("system");
    expect(["dark", "light"]).toContain(resolveTheme("server-gone", look).mode);
  });

  it("sets only the tokens a look changes, and clears them again", () => {
    const root = document.documentElement;
    applyLook({
      base: "light",
      density: "compact",
      tokens: { accent: "#ff0000" },
    });
    expect(root.classList.contains("light")).toBe(true);
    expect(root.style.getPropertyValue("--tmx-accent")).toBe("#ff0000");
    expect(root.style.getPropertyValue("--tmx-row")).toBe("1.85714rem");
    expect(root.style.getPropertyValue("--tmx-content")).toBe("");
    applyLook({ base: "dark", density: "normal", tokens: {} });
    expect(root.classList.contains("light")).toBe(false);
    expect(root.classList.contains("dark")).toBe(true);
    expect(root.style.getPropertyValue("--tmx-accent")).toBe("");
    expect(root.style.getPropertyValue("--tmx-row")).toBe("");
  });

  it("removes the classes old themes left on the page", () => {
    document.documentElement.className = "dracula fs-md";
    applyLook({ base: "dark", density: "normal", tokens: {} });
    expect(document.documentElement.className).toBe("fs-md dark");
  });

  it("ignores a token value it would not accept from a file", () => {
    expect(
      lookVariables({
        base: "dark",
        density: "normal",
        tokens: { accent: "#ff0000" },
      }),
    ).toEqual({ "--tmx-accent": "#ff0000" });
    localStorage.setItem(
      "termix-look",
      JSON.stringify({
        base: "light",
        tokens: { accent: "red; } body { display: none", row: 32 },
      }),
    );
    expect(readCachedLook()).toEqual({
      base: "light",
      density: "normal",
      tokens: { row: 32 },
    });
  });

  it("ships no theme sheets of its own any more", () => {
    expect(fs.existsSync(path.join(ROOT, "src/ui/look/themes"))).toBe(false);
  });
});
