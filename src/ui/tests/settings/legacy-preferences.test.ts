import { afterEach, expect, it, vi } from "vitest";
import { applyFontSize } from "@/theme/saved-choices";

import { switchStorageMode } from "@/settings/you/storage-mode";
import { getUserPreferences, saveUserPreferences } from "@/api/open-tabs-api";
vi.mock("@/api/open-tabs-api", () => ({
  getUserPreferences: vi.fn(),
  saveUserPreferences: vi.fn(async () => {}),
}));
vi.mock("@/i18n/i18n", () => ({
  changeAppLanguage: vi.fn(async () => {}),
  normalizeLanguageCode: (code: string) => code,
}));
afterEach(() => {
  applyFontSize("md");
  localStorage.removeItem("termix-font-size");
});

// Values recorded for admin and Alice in the 26.12.1 SQLite baseline.
it.each([
  ["large", "lg"],
  ["small", "sm"],
])("applies saved 26.12.1 font size %s", (saved, size) => {
  applyFontSize(saved);
  expect(document.documentElement.classList.contains(`fs-${size}`)).toBe(true);
  expect(localStorage.getItem("termix-font-size")).toBe(size);
});

it("applies the admin preferences from 26.12.1 and restores the browser on return", async () => {
  localStorage.setItem("termix-font-size", "xs");
  localStorage.setItem("confirmTabClose", "false");
  vi.mocked(getUserPreferences).mockResolvedValue({
    fontSize: "large",
    language: "en",
    commandPaletteEnabled: true,
    confirmTabClose: true,
  } as Awaited<ReturnType<typeof getUserPreferences>>);
  await switchStorageMode("cloud");
  expect(document.documentElement.classList.contains("fs-lg")).toBe(true);
  expect(localStorage.getItem("confirmTabClose")).toBe("true");
  expect(localStorage.getItem("commandPaletteShortcutEnabled")).toBe("true");
  expect(saveUserPreferences).toHaveBeenCalledWith({ storageMode: "cloud" });
  await switchStorageMode("local");
  expect(document.documentElement.classList.contains("fs-xs")).toBe(true);
  expect(localStorage.getItem("confirmTabClose")).toBe("false");
  expect(localStorage.getItem("termix-local-snapshot")).toBeNull();
  localStorage.removeItem("confirmTabClose");
});
