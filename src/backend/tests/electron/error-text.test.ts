import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const {
  errorCode,
  errorMessage,
} = require("../../../../electron/error-text.cjs");

describe("reading what a catch block caught", () => {
  it("takes the message of an error or anything shaped like one", () => {
    expect(errorMessage(new Error("no disk"))).toBe("no disk");
    expect(errorMessage({ message: "refused" })).toBe("refused");
  });

  it("writes anything else out as text", () => {
    expect(errorMessage("boom")).toBe("boom");
    expect(errorMessage(null)).toBe("null");
    expect(errorMessage(undefined)).toBe("undefined");
  });

  it("reads the code when there is one", () => {
    const missing = Object.assign(new Error("gone"), { code: "ENOENT" });
    expect(errorCode(missing)).toBe("ENOENT");
    expect(errorCode(new Error("plain"))).toBeUndefined();
    expect(errorCode(null)).toBeUndefined();
  });
});
