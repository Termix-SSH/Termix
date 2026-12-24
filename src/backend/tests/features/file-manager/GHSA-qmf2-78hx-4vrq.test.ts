import { describe, expect, it } from "vitest";
import { buildDeleteCommand } from "../../../features/file-manager/operation-commands.js";
import { windowsSearchScript } from "../../../features/file-manager/search-scripts.js";

/** The script inside a `powershell -EncodedCommand` line. */
function decoded(command: string): string {
  const match =
    /^powershell -NoProfile -NonInteractive -EncodedCommand ([\w+/=]+)$/.exec(
      command,
    );
  expect(match).not.toBeNull();
  return Buffer.from(match![1], "base64").toString("utf16le");
}

const QUOTES = ["'", "\u2018", "\u2019", "\u201a", "\u201b"];

/** Where PowerShell ends the string that starts at `from`, and its value. */
function readString(script: string, from: number) {
  let value = "";
  for (let i = from + 1; i < script.length; i++) {
    if (QUOTES.includes(script[i])) {
      if (!QUOTES.includes(script[i + 1])) return { value, end: i };
      i++;
    }
    value += script[i];
  }
  throw new Error("The string never ends");
}

describe("GHSA-qmf2-78hx-4vrq names on Windows hosts stay text", () => {
  it.each(["a&calc.exe&.txt", "a|b", "%PATH%", "$(calc)", "a;b"])(
    "sends %s without the shell seeing it",
    (name) => {
      const { command, commandWithSuccess } = buildDeleteCommand(
        `C:/data/${name}`,
        false,
      );
      expect(decoded(command)).toContain(`'C:\\data\\${name}'`);
      expect(decoded(commandWithSuccess)).toContain(`'C:\\data\\${name}'`);
    },
  );

  it.each(QUOTES)("keeps %s inside the string", (quote) => {
    const name = `a${quote}; calc; #`;
    const script = decoded(
      buildDeleteCommand(`C:/${name}`, true).commandWithSuccess,
    );
    const start = script.indexOf("-LiteralPath ") + "-LiteralPath ".length;
    const read = readString(script, start);
    expect(read.value).toBe(`C:\\${name}`);
    expect(script.slice(read.end + 1)).toMatch(/^ -Recurse -Force /);

    const search = windowsSearchScript(`C:\\${name}`, name, "names");
    const query = readString(search, search.indexOf("$q = ") + 5);
    expect(query.value).toBe(name);
    expect(search[query.end + 1]).toBe("\n");
    const root = readString(
      search,
      search.indexOf("-LiteralPath ") + "-LiteralPath ".length,
    );
    expect(root.value).toBe(`C:\\${name}`);
  });
});
