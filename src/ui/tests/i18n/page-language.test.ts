import { describe, expect, it } from "vitest";
import { changeAppLanguage } from "@/i18n/i18n";

describe("page language", () => {
  it("follows the picked language", async () => {
    await changeAppLanguage("de");
    expect(document.documentElement.lang).toBe("de");
    await changeAppLanguage("zh_TW");
    expect(document.documentElement.lang).toBe("zh-TW");
    await changeAppLanguage("en");
    expect(document.documentElement.lang).toBe("en");
  });
});
