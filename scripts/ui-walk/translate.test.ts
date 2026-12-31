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
});
