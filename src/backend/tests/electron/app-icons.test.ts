import path from "node:path";
import sharp from "sharp";
import { describe, expect, it } from "vitest";

const publicDir = path.resolve(import.meta.dirname, "../../../../public");

async function cornerAlpha(file: string) {
  const data = await sharp(path.join(publicDir, file))
    .ensureAlpha()
    .raw()
    .toBuffer();
  return data[3];
}

describe("app icons", () => {
  it.each(["icon.png", "icons/16x16.png", "icons/32x32.png"])(
    "%s is rounded for desktop",
    async (file) => {
      expect(await cornerAlpha(file)).toBe(0);
    },
  );

  it("stays square where phones cut their own shape", async () => {
    expect(await cornerAlpha("icons/512x512.png")).toBe(255);
  });
});
