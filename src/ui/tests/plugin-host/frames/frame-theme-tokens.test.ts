import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  FRAME_THEME_TOKENS,
  frameThemeStyle,
} from "@/plugin-host/frames/frame-theme-tokens";

const ROOT = path.resolve(import.meta.dirname, "../../../../..");

/** Tokens declared in a top level block of a stylesheet, like :root or .dark. */
function blockTokens(file: string, selector: string): string[] {
  const css = fs.readFileSync(path.join(ROOT, file), "utf8");
  const start = css.search(
    new RegExp(`^${selector.replace(".", "\\.")} \\{`, "m"),
  );
  expect(start, `${selector} in ${file}`).toBeGreaterThanOrEqual(0);
  const body = css.slice(start, css.indexOf("\n}", start));
  return [...body.matchAll(/^\s*--([a-z0-9-]+):/gm)].map((match) => match[1]);
}

const isColor = (name: string) =>
  !name.startsWith("motion-") && name !== "radius";

describe("frame theme tokens", () => {
  afterEach(() => document.documentElement.removeAttribute("style"));

  it("maps every color the plugin kit reads", () => {
    const kit = "packages/plugin-kit/src/ui/index.css";
    const colors = new Set(
      [...blockTokens(kit, ":root"), ...blockTokens(kit, ".dark")].filter(
        isColor,
      ),
    );
    expect(Object.keys(FRAME_THEME_TOKENS).sort()).toEqual([...colors].sort());
  });

  it("maps them to colors core declares", () => {
    const core = new Set(blockTokens("src/ui/theme/legacy.css", ":root"));
    for (const name of Object.values(FRAME_THEME_TOKENS)) {
      expect(core.has(name), name).toBe(true);
    }
  });

  it("sends each color under the kit's name, then the shell's own style", () => {
    const values: Record<string, string> = { background: " #111 ", card: "" };
    const style = frameThemeStyle(
      "--accent-brand: red",
      (name) => values[name] ?? "",
    );
    expect(style).toBe("--background: #111; --accent-brand: red;");
  });

  it("skips a value that could end the declaration", () => {
    const style = frameThemeStyle("", (name) =>
      name === "background" ? "red; color: blue" : name === "card" ? "a}" : "",
    );
    expect(style).toBe("");
  });

  it("sends every --tmx- token too", () => {
    const style = frameThemeStyle("", (name) =>
      name === "tmx-content" ? "#123456" : "",
    );
    expect(style).toBe("--tmx-content: #123456;");
  });

  it("reads the shell's current colors by default", () => {
    document.documentElement.setAttribute(
      "style",
      "--background: rgb(1, 2, 3)",
    );
    expect(frameThemeStyle("")).toContain("--background: rgb(1, 2, 3);");
  });
});
