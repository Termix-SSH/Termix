import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  getLook: vi.fn(),
  saveUserTheme: vi.fn(async () => {}),
  saveDefaultTheme: vi.fn(async (theme: string | null) => ({ theme })),
  saveOwnLook: vi.fn(),
}));
vi.mock("@/api/look-api", () => api);

import {
  chooseCommunityTheme,
  chooseDefaultTheme,
  chooseThemeForAccount,
  FALLBACK_THEME,
  getLookState,
  loadLook,
  refreshLook,
  resetLook,
  resolveThemeId,
} from "@/look/theme-choice";

const response = { themeId: null, defaults: { theme: "nord" } };

beforeEach(() => {
  resetLook();
  api.getLook.mockReset();
  api.saveUserTheme.mockClear();
  api.saveDefaultTheme.mockClear();
});

describe("theme choice", () => {
  it("fetches once per session", async () => {
    api.getLook.mockResolvedValue(response);
    await Promise.all([loadLook(), loadLook()]);
    expect(api.getLook).toHaveBeenCalledTimes(1);
    expect(getLookState()).toEqual({ loaded: true, response });
  });

  it("counts a failed fetch as loaded, so the shell can draw", async () => {
    api.getLook.mockRejectedValue(new Error("offline"));
    await expect(loadLook()).resolves.toBeNull();
    expect(getLookState()).toEqual({ loaded: true, response: null });
  });

  it("drops a reply that comes back after logout", async () => {
    let answer!: (value: unknown) => void;
    api.getLook.mockReturnValueOnce(
      new Promise((resolve) => (answer = resolve)),
    );
    const pending = loadLook();
    resetLook();
    answer(response);
    await pending;
    expect(getLookState()).toEqual({ loaded: false, response: null });
  });

  it("applies a background refresh and keeps the old one when it fails", async () => {
    api.getLook.mockResolvedValueOnce(response);
    await loadLook();
    api.getLook.mockResolvedValueOnce({ ...response, themeId: "gruvbox" });
    await expect(refreshLook()).resolves.toBe(true);
    expect(getLookState().response?.themeId).toBe("gruvbox");
    api.getLook.mockRejectedValueOnce(new Error("offline"));
    await expect(refreshLook()).resolves.toBe(false);
    expect(getLookState().response?.themeId).toBe("gruvbox");
  });

  it("keeps a theme saved while a refresh was on its way", async () => {
    api.getLook.mockResolvedValueOnce(response);
    await loadLook();
    let answer!: (value: unknown) => void;
    api.getLook.mockReturnValueOnce(
      new Promise((resolve) => (answer = resolve)),
    );
    const refreshing = refreshLook();
    await chooseThemeForAccount("dracula");
    answer({ ...response, themeId: "old" });
    await expect(refreshing).resolves.toBe(false);
    expect(api.saveUserTheme).toHaveBeenCalledWith("dracula");
    expect(getLookState().response?.themeId).toBe("dracula");
  });

  it("keeps the applied community theme", async () => {
    api.getLook.mockResolvedValueOnce(response);
    await loadLook();
    const theme = { format: 1, name: "A", base: "dark" as const, tokens: {} };
    const community = { id: "a1", theme };
    api.saveOwnLook.mockResolvedValue({ community, density: "normal" });
    await chooseCommunityTheme("a1", theme);
    expect(api.saveOwnLook).toHaveBeenCalledWith({ community });
    expect(getLookState().response?.community).toEqual(community);
  });

  it("saves the admin default", async () => {
    api.getLook.mockResolvedValueOnce(response);
    await loadLook();
    await chooseDefaultTheme("light");
    expect(api.saveDefaultTheme).toHaveBeenCalledWith("light");
    expect(getLookState().response?.defaults).toEqual({ theme: "light" });
  });
});

describe("resolveThemeId", () => {
  it("prefers the account, then this browser, then the admin default", () => {
    expect(
      resolveThemeId({ themeId: "a", defaults: { theme: "c" } }, "b"),
    ).toBe("a");
    expect(
      resolveThemeId({ themeId: null, defaults: { theme: "c" } }, "b"),
    ).toBe("b");
    expect(
      resolveThemeId({ themeId: null, defaults: { theme: "c" } }, null),
    ).toBe("c");
    expect(resolveThemeId(null, null)).toBe(FALLBACK_THEME);
  });
});
