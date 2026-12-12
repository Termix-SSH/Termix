import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import en from "@/locales/en.json";
import {
  BUILTIN_THEMES,
  effectiveThemeId,
  getTheme,
  listThemes,
  themeLabel,
  themeMode,
} from "@/look/theme-registry";
import { themeCssText } from "@/look/theme-css-text";

const THEMES_DIR = path.resolve(__dirname, "../../look/themes");

function lookup(key: string): unknown {
  return key
    .split(".")
    .reduce<unknown>(
      (node, part) => (node as Record<string, unknown> | undefined)?.[part],
      en,
    );
}

describe("theme registry", () => {
  it("has the thirteen themes, light and dark first", () => {
    const ids = listThemes().map((theme) => theme.id);
    expect(ids.slice(0, 2)).toEqual(["light", "dark"]);
    expect(ids).toHaveLength(13);
    expect(ids).toContain("dracula");
    expect(ids).toContain("colorblind-light");
  });

  it("ships a sheet for every theme that styles only its own class", () => {
    const index = fs.readFileSync(path.join(THEMES_DIR, "index.css"), "utf8");
    for (const theme of BUILTIN_THEMES) {
      const css = fs.readFileSync(
        path.join(THEMES_DIR, `${theme.id}.css`),
        "utf8",
      );
      expect(css.trimStart().startsWith(`.${theme.id} {`)).toBe(true);
      expect(index).toContain(`@import "./${theme.id}.css";`);
    }
  });

  it("has an English label for every theme", () => {
    for (const theme of BUILTIN_THEMES) {
      expect(typeof lookup(theme.label)).toBe("string");
    }
  });

  it("reports each theme's mode, following the OS for system and unknown ids", () => {
    expect(themeMode("light")).toBe("light");
    expect(themeMode("nord")).toBe("dark");
    expect(themeMode("high-contrast-light")).toBe("light");
    expect(["light", "dark"]).toContain(themeMode("system"));
    expect(themeMode("gone")).toBe(themeMode("system"));
  });

  it("shows system for a saved theme that is not one of ours", () => {
    expect(effectiveThemeId("nord")).toBe("nord");
    expect(effectiveThemeId("system")).toBe("system");
    expect(effectiveThemeId("paper")).toBe("system");
    expect(getTheme("paper")).toBeUndefined();
  });

  it("translates labels with core's strings", () => {
    const t = ((key: string) => `t(${key})`) as never;
    expect(themeLabel(BUILTIN_THEMES[0], t)).toBe(
      `t(${BUILTIN_THEMES[0].label})`,
    );
  });

  it("gives frames a theme's sheet as text, and nothing for an unknown id", async () => {
    // Vitest blanks CSS, so only the lookup is checked here.
    const sheets = await themeCssText("dracula");
    expect(sheets).toHaveLength(1);
    expect(typeof sheets[0]).toBe("string");
    expect(await themeCssText("paper")).toEqual([]);
  });
});
