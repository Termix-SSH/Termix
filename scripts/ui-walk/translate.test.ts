import { describe, expect, it } from "vitest";
import { translated, translations } from "./translate.mjs";

describe("translated", () => {
  it("finds a name whose translation takes a value", () => {
    const name = translated(/^Account menu/, translations("ar")) as RegExp;
    const arabic = name.source.split("|").pop()!;
    expect(arabic).not.toContain("name");
    expect(name.test(arabic.replace(/[\^()]/g, "").replace(".+", "test"))).toBe(
      true,
    );
  });

  it("fills a value into the translations, like a row's name", () => {
    const name = translated("Move Lab", translations("de")) as RegExp;
    expect(name.test("Lab verschieben")).toBe(true);
    expect(name.test("Move Lab")).toBe(true);
    expect(name.test("Lab")).toBe(false);
  });
});
