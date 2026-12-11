import { expect, it } from "vitest";
import { hasMarker } from "./frame.mjs";

it("requires a shell output line separate from the typed command", () => {
  expect(hasMarker("PS C:> echo termix42\r\n", "termix42")).toBe(false);
  expect(
    hasMarker("echo termix42\r\n\x1b[32mtermix42\x1b[0m\r\n$ ", "termix42"),
  ).toBe(true);
});
