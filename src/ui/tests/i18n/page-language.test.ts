import { describe, expect, it, vi } from "vitest";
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

  it("is kept in storage and a cookie, and read back from either", async () => {
    await changeAppLanguage("de");
    expect(localStorage.getItem("i18nextLng")).toBe("de");
    expect(document.cookie).toContain("i18nextLng=de");

    localStorage.clear();
    vi.resetModules();
    const again = await import("@/i18n/i18n");
    expect(again.default.language).toBe("de");
    expect(document.documentElement.lang).toBe("de");
    await again.changeAppLanguage("en");
  });
});
