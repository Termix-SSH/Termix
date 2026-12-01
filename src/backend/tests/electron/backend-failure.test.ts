import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const {
  classifyBackendFailure,
  failureLines,
} = require("../../../../electron/backend-failure.cjs");

describe("classifyBackendFailure", () => {
  it("finds a port conflict", () => {
    const failure = classifyBackendFailure(
      "Error: listen EADDRINUSE: address already in use :::30001",
    );
    expect(failure).toMatchObject({ reason: "port-in-use", port: 30001 });
  });

  it("finds a native module built for another version", () => {
    const output =
      "[ERROR] Failed to initialize backend services\nError: The module 'better_sqlite3.node'\nwas compiled against a different Node.js version using\nNODE_MODULE_VERSION 148. This version of Node.js requires\nNODE_MODULE_VERSION 150.";
    const failure = classifyBackendFailure("", output);
    expect(failure.reason).toBe("native-module");
    expect(failure.lines.at(-1)).toBe("NODE_MODULE_VERSION 150.");
  });

  it("keeps the last lines of a crash", () => {
    const failure = classifyBackendFailure("boom\nError: something broke\n");
    expect(failure).toMatchObject({
      reason: "crashed",
      lines: ["boom", "Error: something broke"],
    });
  });
});

describe("failureLines", () => {
  it("keeps only the last 15 lines", () => {
    const output = Array.from({ length: 40 }, (_, i) => `line ${i}`).join("\n");
    const lines = failureLines(output, "");
    expect(lines).toHaveLength(15);
    expect(lines[0]).toBe("line 25");
  });

  it("hides secrets and the home folder", () => {
    const lines = failureLines(
      [
        "at C:\\Users\\alice\\AppData\\Roaming\\termix\\db.sqlite",
        "Authorization: Bearer abc.def-ghi",
        "url?token=12345&x=1 key=supersecret",
        "api key tmx_1b4119d57a72a8c7",
        "jwt eyJhbGciOi.eyJzdWIiOiIx.c2lnbmF0dXJl",
      ].join("\n"),
      "C:\\Users\\alice",
    );
    expect(lines.join("\n")).not.toMatch(
      /alice|abc\.def|12345|supersecret|1b4119|c2lnbmF0dXJl/,
    );
    expect(lines[0]).toBe("at ~\\AppData\\Roaming\\termix\\db.sqlite");
  });

  it("shortens very long lines", () => {
    const [line] = failureLines("x".repeat(1000), "");
    expect(line.length).toBe(303);
  });
});
