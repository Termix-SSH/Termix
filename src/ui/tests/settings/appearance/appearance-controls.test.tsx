import { beforeEach, describe, expect, it, vi } from "vitest";

const prefsApi = vi.hoisted(() => ({
  getUserPreferences: vi.fn(),
  saveUserPreferences: vi.fn(async () => {}),
}));
vi.mock("@/api/open-tabs-api", () => prefsApi);

const lookApi = vi.hoisted(() => ({
  getLook: vi.fn(),
  saveUserTheme: vi.fn(async () => {}),
  saveDefaultTheme: vi.fn(),
}));
vi.mock("@/api/look-api", () => lookApi);

const theme = vi.hoisted(() => ({
  value: "dark",
  setTheme: vi.fn(),
  setThemePreview: vi.fn(),
}));
vi.mock("@/components/use-theme", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useTheme: () => ({
    theme: theme.value,
    setTheme: theme.setTheme,
    setThemePreview: theme.setThemePreview,
  }),
}));

import { isHexColor } from "@/settings/appearance/appearance-controls";

beforeEach(() => {
  localStorage.clear();
  prefsApi.getUserPreferences.mockReset();
  prefsApi.saveUserPreferences.mockClear();
  theme.setTheme.mockClear();
  theme.setThemePreview.mockClear();
  lookApi.saveUserTheme.mockClear();
});

describe("isHexColor", () => {
  it("accepts 3 and 6 digit hex only", () => {
    expect(isHexColor("#fff")).toBe(true);
    expect(isHexColor("#f59145")).toBe(true);
    expect(isHexColor("f59145")).toBe(false);
    expect(isHexColor("#f5914")).toBe(false);
    expect(isHexColor("red")).toBe(false);
  });
});
