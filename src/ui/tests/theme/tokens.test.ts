import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  DENSITY_PRESETS,
  TOKEN_ALIASES,
  TOKENS,
  TOKENS_BY_NAME,
  tokenCss,
} from "@/theme/tokens";
import { cleanTokenValue } from "@/theme/theme-file";
import { contrastRatio, TEXT_PAIRS } from "@/theme/contrast";

const names = JSON.parse(
  fs.readFileSync(
    path.join(process.cwd(), "src/ui/theme/token-names.json"),
    "utf8",
  ),
) as string[];

describe("tokens", () => {
  it("have unique names, a use line and clean default values", () => {
    expect(TOKENS_BY_NAME.size).toBe(TOKENS.length);
    for (const token of TOKENS) {
      expect(token.use.length, token.name).toBeGreaterThan(3);
      for (const base of ["dark", "light"] as const) {
        expect(cleanTokenValue(token, token[base]), token.name).toEqual(
          token[base],
        );
      }
      if (token.kind === "length" || token.kind === "number") {
        expect(token.min, token.name).toBeTypeOf("number");
        expect(token.max, token.name).toBeTypeOf("number");
      }
    }
  });

  it("never lose a shipped name without an alias", () => {
    for (const name of names) {
      const target = TOKEN_ALIASES[name] ?? name;
      expect(
        TOKENS_BY_NAME.has(target),
        `token ${name} was removed; add it to TOKEN_ALIASES`,
      ).toBe(true);
    }
    for (const token of TOKENS) {
      expect(
        names,
        "run node scripts/generate-theme-css.mjs to record new tokens",
      ).toContain(token.name);
    }
  });

  it("keep text at 4.5 to 1 or more in dark and light", () => {
    for (const base of ["dark", "light"] as const) {
      for (const [fg, bg] of TEXT_PAIRS) {
        const ratio = contrastRatio(
          String(TOKENS_BY_NAME.get(fg)![base]),
          String(TOKENS_BY_NAME.get(bg)![base]),
        );
        expect(ratio, `${base} ${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("keep status text readable on a selected row", () => {
    for (const base of ["dark", "light"] as const) {
      for (const fg of ["fg-dim", "ok", "warn", "error"]) {
        const ratio = contrastRatio(
          String(TOKENS_BY_NAME.get(fg)![base]),
          String(TOKENS_BY_NAME.get("selected")![base]),
        );
        expect(ratio, `${base} ${fg} on selected`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("density presets only move spacing and sizes, inside the limits", () => {
    for (const preset of Object.values(DENSITY_PRESETS)) {
      for (const [name, value] of Object.entries(preset)) {
        const token = TOKENS_BY_NAME.get(name)!;
        expect(["spacing", "sizes"]).toContain(token.group);
        expect(value).toBeGreaterThanOrEqual(token.min!);
        expect(value).toBeLessThanOrEqual(token.max!);
      }
    }
  });

  it("write lengths in rem and lines in px", () => {
    const row = TOKENS_BY_NAME.get("row")!;
    expect(tokenCss(row, 28)).toBe("2rem");
    expect(tokenCss(TOKENS_BY_NAME.get("line-width")!, 2)).toBe("2px");
    expect(tokenCss(TOKENS_BY_NAME.get("radius-pane")!, 0)).toBe("0px");
    expect(tokenCss(TOKENS_BY_NAME.get("shadow-menu")!, "none")).toBe("none");
  });

  it("draw plain border classes at the theme line width", () => {
    const css = fs.readFileSync(
      path.join(process.cwd(), "src/ui/theme.css"),
      "utf8",
    );
    expect(css).toContain("--default-border-width: var(--tmx-line-width);");
  });

  it("define every container size the screens use", () => {
    const css = fs.readFileSync(
      path.join(process.cwd(), "src/ui/theme.css"),
      "utf8",
    );
    const used = new Set<string>();
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const file = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (entry.name !== "tests") walk(file);
        } else if (/\.tsx?$/.test(entry.name)) {
          const text = fs.readFileSync(file, "utf8");
          for (const m of text.matchAll(
            /[\s"'`]@(\d?x[sl]|sm|md|lg)(?:\/[\w-]+)?:/g,
          ))
            used.add(m[1]);
        }
      }
    };
    walk(path.join(process.cwd(), "src/ui"));
    expect(used.size).toBeGreaterThan(0);
    for (const size of used) expect(css).toContain(`--container-${size}:`);
  });
});
