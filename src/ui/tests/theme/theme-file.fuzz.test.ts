/** Theme files someone downloaded, and the look the server hands back. */
import assert from "node:assert";
import {
  parseThemeFile,
  resolveTokens,
  sanitizeUserLook,
  serializeThemeFile,
  type ThemeFile,
} from "@/theme/theme-file";
import { fuzz, hostile } from "../../../backend/tests/fuzz/harness";

const theme: ThemeFile = {
  format: 1,
  name: "Night",
  author: "ada",
  base: "dark",
  tokens: resolveTokens("dark"),
};

/** A theme written back and read again is the same theme. */
function roundTrip(read: ThemeFile): void {
  const again = parseThemeFile(serializeThemeFile(read));
  assert(again.ok, "its own file was refused");
  assert.deepStrictEqual(again.theme, read);
}

fuzz({
  name: "theme-file",
  input: hostile(
    [
      serializeThemeFile(theme),
      '{"format":1,"name":"a","tokens":{"accent":"#f00","radius":4}}',
      '{"density":"compact","community":{"id":"night","theme":{"format":1}}}',
    ],
    {
      words: [
        '"__proto__":',
        '"constructor":',
        '"tokens":{',
        "url(x)",
        "var(--a)",
        ";",
        "}",
        "\\u202e",
        "1e999",
        "-0",
        "null",
        "[",
      ],
    },
  ),
  run(input) {
    const text = input.toString("utf8");
    const read = parseThemeFile(text);
    if (read.ok) roundTrip(read.theme);

    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch {
      return;
    }
    parseThemeFile(data);
    const look = sanitizeUserLook(data);
    if (look?.theme) roundTrip(look.theme);
  },
});
