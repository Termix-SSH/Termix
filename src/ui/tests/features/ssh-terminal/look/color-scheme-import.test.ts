import { describe, expect, it } from "vitest";
import {
  cleanSchemeName,
  MAX_SCHEME_FILE_BYTES,
  parseColorSchemes,
} from "../../../../features/ssh-terminal/look/color-scheme-import";

const NAMES = [
  "black",
  "red",
  "green",
  "yellow",
  "blue",
  "magenta",
  "cyan",
  "white",
];

const itermColor = (key: string, r: number, g: number, b: number) =>
  `<key>${key}</key><dict><key>Color Space</key><string>sRGB</string>` +
  `<key>Red Component</key><real>${r}</real>` +
  `<key>Green Component</key><real>${g}</real>` +
  `<key>Blue Component</key><real>${b}</real></dict>`;

const iterm = (body: string) =>
  `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>${body}</dict></plist>`;

const ansi = (suffix = "") =>
  Array.from({ length: 16 }, (_, i) =>
    itermColor(`Ansi ${i} Color${suffix}`, i / 15, 0, 1),
  ).join("");

describe("iTerm2", () => {
  it("reads the colors of an .itermcolors file", async () => {
    const [scheme] = await parseColorSchemes(
      "Night Owl.itermcolors",
      iterm(
        ansi() +
          itermColor("Background Color", 0, 0, 0) +
          itermColor("Foreground Color", 1, 1, 1) +
          itermColor("Cursor Color", 1, 0, 0) +
          itermColor("Selection Color", 0.5, 0.5, 0.5),
      ),
    );
    expect(scheme.name).toBe("Night Owl");
    expect(scheme.colors).toMatchObject({
      background: "#000000",
      foreground: "#ffffff",
      cursor: "#ff0000",
      cursorAccent: "#000000",
      selectionBackground: "#808080",
      black: "#0000ff",
      brightWhite: "#ff00ff",
    });
  });

  it("uses the dark set when an export only has light and dark", async () => {
    const [scheme] = await parseColorSchemes(
      "two.itermcolors",
      iterm(
        ansi(" (Dark)") +
          itermColor("Background Color (Dark)", 0, 0, 0) +
          itermColor("Foreground Color (Dark)", 1, 1, 1),
      ),
    );
    expect(scheme.colors.background).toBe("#000000");
  });

  it("refuses entities and files that are not a plist", async () => {
    await expect(
      parseColorSchemes(
        "x.itermcolors",
        '<!DOCTYPE plist [<!ENTITY a "aaaa">]><plist><dict/></plist>',
      ),
    ).rejects.toMatchObject({ problem: "unreadable" });
    await expect(
      parseColorSchemes("x.itermcolors", "<html></html>"),
    ).rejects.toMatchObject({ problem: "unreadable" });
  });
});

const windowsScheme = (name: string) => ({
  name,
  background: "#012456",
  foreground: "#CCC",
  cursorColor: "#FFFFFF",
  purple: "#881798",
  brightPurple: "#B4009E",
  ...Object.fromEntries(
    NAMES.filter((n) => n !== "magenta").map((n) => [n, "#111111"]),
  ),
});

describe("Windows Terminal", () => {
  it("reads one scheme", async () => {
    const [scheme] = await parseColorSchemes(
      "campbell.json",
      JSON.stringify(windowsScheme("Campbell")),
    );
    expect(scheme.name).toBe("Campbell");
    expect(scheme.colors).toMatchObject({
      background: "#012456",
      foreground: "#cccccc",
      cursor: "#ffffff",
      magenta: "#881798",
      brightMagenta: "#b4009e",
      // Missing bright colors take the normal one.
      brightRed: "#111111",
    });
  });

  it("reads every scheme of a settings file with comments", async () => {
    const text = `// settings.json
{
  "$schema": "https://aka.ms/terminal-profiles-schema",
  /* block */
  "schemes": [
    ${JSON.stringify(windowsScheme("One // not a comment"))},
    ${JSON.stringify(windowsScheme("Two,]"))},
    { "name": "Empty" },
  ],
}`;
    const schemes = await parseColorSchemes("settings.json", text);
    expect(schemes.map((s) => s.name)).toEqual([
      "One // not a comment",
      "Two,]",
    ]);
  });

  it("only takes colors", async () => {
    const [scheme] = await parseColorSchemes(
      "bad.json",
      JSON.stringify({
        ...windowsScheme("<img src=x>\u0007"),
        selectionBackground: "url(https://example.com)",
        extra: "#ffffff",
      }),
    );
    expect(scheme.name).toBe("img src=x");
    expect(scheme.colors.selectionBackground).toMatch(/^#[0-9a-f]{6}$/);
    expect(scheme.colors).not.toHaveProperty("extra");
  });

  it("says so when a file is broken, empty or too big", async () => {
    await expect(parseColorSchemes("a.json", "{")).rejects.toMatchObject({
      problem: "unreadable",
    });
    await expect(parseColorSchemes("a.json", "{}")).rejects.toMatchObject({
      problem: "noColors",
    });
    await expect(
      parseColorSchemes("a.json", " ".repeat(MAX_SCHEME_FILE_BYTES + 1)),
    ).rejects.toMatchObject({ problem: "tooLarge" });
  });
});

describe("Alacritty", () => {
  const colors = (name: string, quote: string) =>
    NAMES.map((n) => `${name === "toml" ? `${n} =` : `    ${n}:`} ${quote}`);

  it("reads TOML", async () => {
    const [scheme] = await parseColorSchemes(
      "gruvbox.toml",
      [
        "[colors.primary]",
        'background = "#282828"',
        'foreground = "0xebdbb2"',
        "[colors.cursor]",
        'text = "CellBackground"',
        'cursor = "#fe8019"',
        "[colors.normal]",
        ...colors("toml", '"#cc241d"'),
        "[colors.bright]",
        ...colors("toml", '"#fb4934"'),
      ].join("\n"),
    );
    expect(scheme.name).toBe("gruvbox");
    expect(scheme.colors).toMatchObject({
      background: "#282828",
      foreground: "#ebdbb2",
      cursor: "#fe8019",
      cursorAccent: "#282828",
      red: "#cc241d",
      brightRed: "#fb4934",
    });
  });

  it("reads the old YAML, anchors and unquoted numbers included", async () => {
    const [scheme] = await parseColorSchemes(
      "old.yml",
      [
        "schemes:",
        "  mine: &mine",
        "    primary:",
        "      background: 0x001122",
        "      foreground: '#ddeeff'",
        "    normal:",
        ...colors("yaml", "'0x445566'").map((line) => `  ${line}`),
        "colors: *mine",
      ].join("\n"),
    );
    expect(scheme.colors).toMatchObject({
      background: "#001122",
      foreground: "#ddeeff",
      cyan: "#445566",
      brightCyan: "#445566",
    });
  });

  it("rejects broken files and configs without colors", async () => {
    await expect(parseColorSchemes("a.toml", "[[")).rejects.toMatchObject({
      problem: "unreadable",
    });
    await expect(
      parseColorSchemes("a.yml", "font:\n  size: 12"),
    ).rejects.toMatchObject({ problem: "noColors" });
  });
});

describe("cleanSchemeName", () => {
  it("drops control characters and keeps it short", () => {
    expect(cleanSchemeName("  a\u0000b\u202e  c ")).toBe("a b c");
    expect(cleanSchemeName("x".repeat(200))).toHaveLength(64);
    expect(cleanSchemeName(7)).toBe("");
  });
});

it("refuses a broken file at once instead of hanging", async () => {
  const started = performance.now();

  await expect(
    parseColorSchemes("a.yaml", `colors: ${"{".repeat(3000)}`),
  ).rejects.toThrow();
  await expect(
    parseColorSchemes("a.json", `"${'\\"'.repeat(100_000)}`),
  ).rejects.toThrow();

  expect(performance.now() - started).toBeLessThan(3000);
});

it("does not spend seconds on a long line full of YAML errors", async () => {
  const text = `colors:\n  primary: {b${"<!DOCTYPE a [<!ENTITY b 'cc'>]>".repeat(8000)}`;
  const started = performance.now();

  await expect(parseColorSchemes("a.yaml", text)).rejects.toThrow();

  expect(performance.now() - started).toBeLessThan(1000);
});
