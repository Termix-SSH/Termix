import { describe, expect, it } from "vitest";
import { onDisk } from "../../utils/on-disk.js";

describe("onDisk", () => {
  it.each([
    [
      "/opt/Termix/resources/app.asar/dist/a.js",
      "/opt/Termix/resources/app.asar.unpacked/dist/a.js",
    ],
    [
      "C:\\Termix\\resources\\app.asar\\dist\\a.js",
      "C:\\Termix\\resources\\app.asar.unpacked\\dist\\a.js",
    ],
    [
      "/Termix.app/Contents/Resources/app-arm64.asar/a.js",
      "/Termix.app/Contents/Resources/app-arm64.asar.unpacked/a.js",
    ],
  ])("points %s at the unpacked copy", (from, to) => {
    expect(onDisk(from)).toBe(to);
    expect(onDisk(to)).toBe(to);
  });

  it("leaves paths outside a package alone", () => {
    expect(onDisk("/app/dist/backend/a.js")).toBe("/app/dist/backend/a.js");
  });
});
