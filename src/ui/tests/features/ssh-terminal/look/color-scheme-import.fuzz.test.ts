/** Color scheme files of other terminals. */
import assert from "node:assert";
import { parseColorSchemes } from "@/features/ssh-terminal/look/color-scheme-import";
import { fuzz, hostile } from "../../../../../backend/tests/fuzz/harness";

const names = [
  "black",
  "red",
  "green",
  "yellow",
  "blue",
  "purple",
  "cyan",
  "white",
];
const color = (i: number) => `#${(i * 1234567).toString(16).padStart(6, "0")}`;
const dict = (i: number) =>
  `<dict><key>Red Component</key><real>0.${i}</real><key>Green Component</key><real>0.5</real><key>Blue Component</key><real>1</real></dict>`;

const samples: Record<string, string> = {
  itermcolors: `<?xml version="1.0"?><plist version="1.0"><dict><key>Background Color</key>${dict(0)}<key>Foreground Color</key>${dict(9)}${names.map((_, i) => `<key>Ansi ${i} Color</key>${dict(i)}`).join("")}</dict></plist>`,
  json: `// settings\n{"schemes":[{"name":"a","background":"#000000","foreground":"#ffffff",${names.map((name, i) => `"${name}":"${color(i)}"`).join(",")},},],}`,
  toml: `[colors.primary]\nbackground = "#000000"\nforeground = "#ffffff"\n[colors.normal]\n${names.map((name, i) => `${name === "purple" ? "magenta" : name} = "${color(i)}"`).join("\n")}\n`,
  yaml: `colors:\n  primary: {background: 0x000000, foreground: '#fff'}\n  normal:\n${names.map((name, i) => `    ${name === "purple" ? "magenta" : name}: '${color(i)}'`).join("\n")}\n`,
};

const words = [
  "/*",
  '"',
  ",",
  "}",
  "<!DOCTYPE a [<!ENTITY b 'cc'>]>",
  "<dict>",
  "&a ",
  "*a ",
  "<<: *a\n",
  "[a.a.a]\n",
  "[[a]]\n",
  "{",
  "1e999",
  "0xffffffffff",
];

for (const [extension, sample] of Object.entries(samples)) {
  fuzz({
    name: `color-scheme-${extension}`,
    input: hostile([sample], { words }),
    errors: ["SchemeImportError"],
    async run(input) {
      const found = await parseColorSchemes(
        `a.${extension}`,
        input.toString("utf8"),
      );
      for (const scheme of found) {
        assert(scheme.name && scheme.name.length <= 100);
        for (const value of Object.values(scheme.colors)) {
          assert.match(value as string, /^#[0-9a-f]{6}([0-9a-f]{2})?$/i);
        }
      }
    },
  });
}
