import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { escapeSingleQuoted, shellQuote } from "../../../types/shell-quote.js";

const nasty = [
  "plain",
  "it's",
  "'",
  "''",
  "a b\tc\nd",
  "$(touch /tmp/pwned)",
  "`id`",
  "; rm -rf / #",
  "\\'\\",
  '"double"',
  "*?[]{}~!&|<>",
];

describe("shellQuote", () => {
  it("wraps and escapes single quotes", () => {
    expect(shellQuote("it's")).toBe(`'it'\\''s'`);
    expect(escapeSingleQuoted("a'b")).toBe(`a'\\''b`);
  });

  it.skipIf(process.platform === "win32")(
    "gives back the exact value through a real shell",
    () => {
      for (const value of nasty) {
        const out = execFileSync(
          "sh",
          ["-c", `printf %s ${shellQuote(value)}`],
          {
            encoding: "utf8",
          },
        );
        expect(out).toBe(value);
      }
    },
  );

  it.skipIf(process.platform === "win32")(
    "survives nesting inside sh -c",
    () => {
      for (const value of nasty) {
        const inner = `printf %s ${shellQuote(value)}`;
        const out = execFileSync("sh", ["-c", `sh -c ${shellQuote(inner)}`], {
          encoding: "utf8",
        });
        expect(out).toBe(value);
      }
    },
  );
});
