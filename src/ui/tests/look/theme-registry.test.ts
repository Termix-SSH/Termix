import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import en from "@/locales/en.json";
import type { LookResponse } from "@/api/look-api";
import {
  BUILTIN_THEMES,
  OWN_THEME,
  drawnThemeId,
  effectiveThemeId,
  getTheme,
  groupThemes,
  listThemes,
  resolveTheme,
  themeLabel,
} from "@/look/theme-registry";
import { THEME_PRESETS } from "@/theme/presets";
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

  it("builds in Dark, Light and the presets", () => {
    const ids = BUILTIN_THEMES.map((theme) => theme.id);
    expect(ids.slice(0, 2)).toEqual(["dark", "light"]);
    expect(ids.slice(2)).toEqual(THEME_PRESETS.map((preset) => preset.id));
    expect(listThemes(null)).toEqual(BUILTIN_THEMES);
  });

  it("has an English label for each built in theme", () => {
    for (const theme of BUILTIN_THEMES) {
      expect(typeof lookup(theme.label)).toBe("string");
    }
  });

  it("lists the user's own theme and the server's themes after them", () => {
    const ids = listThemes(look).map((theme) => theme.id);
    expect(ids.slice(0, 2)).toEqual(["dark", "light"]);
    expect(ids.slice(-2)).toEqual([OWN_THEME, "server-blue"]);
    const t = ((key: string) => key) as never;
    expect(themeLabel(getTheme("server-blue", look)!, t)).toBe("Blue");
    expect(getTheme(OWN_THEME, look)!.swatch.accent).toBe("#ff0000");
  });

  it("keeps the old theme ids, so a saved old theme shows its preset", () => {
    expect(effectiveThemeId("dracula", null)).toBe("dracula");
    expect(resolveTheme("dracula", null).mode).toBe("dark");
    expect(resolveTheme("high-contrast-light", null).mode).toBe("light");
    expect(resolveTheme("colorblind-light", null).mode).toBe("light");
    expect(getTheme("nord", null)!.terminal).toBe("nord");
  });

  it("puts every theme under one heading", () => {
    const t = ((key: string) => key.split(".").at(-1)) as never;
    const groups = groupThemes(listThemes(look), t);
    expect(groups.map((group) => group.label)).toEqual([
      "groupDark",
      "groupLight",
      "groupAccess",
      "groupYours",
      "groupShared",
    ]);
    const ids = (at: number) => groups[at].themes.map((theme) => theme.id);
    expect(ids(0).slice(0, 3)).toEqual(["dark", "midnight", "black"]);
    expect(ids(1)[0]).toBe("light");
    expect(ids(2)).toHaveLength(4);
    expect(ids(3)).toEqual([OWN_THEME]);
    expect(groups.flatMap((group) => group.themes)).toHaveLength(
      listThemes(look).length,
    );
  });

  it("names the theme on screen, with System settled", () => {
    expect(drawnThemeId({ theme: "nord", mode: "dark" })).toBe("nord");
    expect(drawnThemeId({ theme: "system", mode: "light" })).toBe("light");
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

describe("the community theme", () => {
  const look = {
    themeId: "community",
    defaults: { theme: null },
    community: { id: "evergreen", theme: own },
  } as LookResponse;

  it("is listed from its stored copy and drawn like any theme", () => {
    expect(effectiveThemeId("community", look)).toBe("community");
    expect(resolveTheme("community", look).tokens).toEqual(own.tokens);
    expect(effectiveThemeId("community", null)).toBe("system");
  });
});
