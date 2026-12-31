import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { quoteFieldValue } from "../../../types/snippets/field-quote.js";

const ODD = `a'b"c $HOME $(id) \`id\` \\ ; | & * ~ # !\nsecond line `;

const run = (command: string) =>
  execFileSync("bash", ["-c", command], { encoding: "utf8" });

describe.skipIf(process.platform === "win32")(
  "an odd value in a command",
  () => {
    it.each([
      ["bare", "printf %s ", ""],
      ["in single quotes", "printf %s 'x", "y'"],
      ["in double quotes", 'printf %s "x', 'y"'],
      ["in a command in double quotes", 'printf %s "$(printf %s ', ')"'],
      ["after a comment", "# it's\nprintf %s ", ""],
      ["after a here string", "cat <<< x >/dev/null; printf %s ", ""],
      ["inside brackets", "(printf %s ", ")"],
      ["after an expansion", "printf %s ${NOPE}$'a\\t' ", ""],
    ])("reaches the program as it is, %s", (_name, before, after) => {
      const quoted = quoteFieldValue(before, ODD);
      expect(quoted).not.toBeNull();
      const plain = run(`${before}__V__${after}`);
      expect(run(`${before}${quoted}${after}`)).toBe(
        plain.replace("__V__", () => ODD),
      );
    });

    it.each([
      "echo `",
      "echo $",
      "echo \\",
      "echo ${A:-",
      "echo $'",
      "echo $((1 + ",
      "((i = ",
      "cat <<EOF\n",
      "case $x in a) echo $(",
    ])("stays a placeholder after %j", (before) => {
      expect(quoteFieldValue(before, ODD)).toBeNull();
    });
  },
);
