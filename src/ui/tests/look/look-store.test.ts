import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  getLook: vi.fn(),
  saveUserLook: vi.fn(async () => {}),
  saveDefaultLook: vi.fn(
    async (d: { layout?: string | null; theme?: string | null }) => ({
      layout: d.layout ?? null,
      theme: d.theme ?? null,
    }),
  ),
}));
vi.mock("@/api/look-api", () => api);

import {
  chooseDefaultLook,
  chooseLayout,
  chooseThemeForAccount,
  chosenLayoutId,
  getLookState,
  loadLook,
  refreshLook,
  reloadLook,
  resetLook,
  safeLayoutRequested,
} from "@/look/look-store";

const response = {
  layoutId: null,
  themeId: null,
  defaults: { layout: "admin-pick", theme: null },
  defaultLook: { layout: null, theme: null },
  safeLayout: false,
  unavailable: [],
};

beforeEach(() => {
  localStorage.clear();
  resetLook();
  api.getLook.mockReset();
  api.saveUserLook.mockClear();
});
afterEach(() => window.history.replaceState(null, "", "/"));

describe("look store", () => {
  it("fetches once and resolves the layout", async () => {
    api.getLook.mockResolvedValue(response);
    await Promise.all([loadLook(), loadLook()]);
    expect(api.getLook).toHaveBeenCalledTimes(1);
    expect(chosenLayoutId()).toBe("admin-pick");
    expect(localStorage.getItem("termix-layout")).toBe("admin-pick");
  });

  it("keeps the newest reply when an older one comes back last", async () => {
    let answerFirst!: (value: unknown) => void;
    api.getLook
      .mockReturnValueOnce(new Promise((resolve) => (answerFirst = resolve)))
      .mockResolvedValueOnce({ ...response, layoutId: "saved" });
    const first = loadLook();
    await reloadLook();
    answerFirst(response);
    await first;
    expect(getLookState().response?.layoutId).toBe("saved");
    expect(chosenLayoutId()).toBe("saved");
  });

  it("drops a reply that comes back after logout", async () => {
    let answer!: (value: unknown) => void;
    api.getLook.mockReturnValueOnce(
      new Promise((resolve) => (answer = resolve)),
    );
    const pending = loadLook();
    resetLook();
    answer({ ...response, layoutId: "saved" });
    await pending;
    expect(getLookState()).toEqual({ loaded: false, response: null });
  });

  describe("refreshing in the background", () => {
    it("applies the new reply over an older one still on its way", async () => {
      let answerFirst!: (value: unknown) => void;
      api.getLook
        .mockReturnValueOnce(new Promise((resolve) => (answerFirst = resolve)))
        .mockResolvedValueOnce({ ...response, layoutId: "saved" });
      const first = loadLook();
      await expect(refreshLook()).resolves.toBe(true);
      answerFirst(response);
      await first;
      expect(getLookState().response?.layoutId).toBe("saved");
      await expect(loadLook()).resolves.toMatchObject({ layoutId: "saved" });
    });

    it("keeps the look it has when the read fails", async () => {
      api.getLook.mockResolvedValueOnce({ ...response, layoutId: "saved" });
      await loadLook();
      api.getLook.mockRejectedValueOnce(new Error("offline"));
      await expect(refreshLook()).resolves.toBe(false);
      expect(getLookState()).toEqual({
        loaded: true,
        response: { ...response, layoutId: "saved" },
      });
    });

    it("keeps a layout saved while the read was on its way", async () => {
      api.getLook.mockResolvedValueOnce({ ...response, layoutId: "old" });
      await loadLook();
      let answer!: (value: unknown) => void;
      api.getLook.mockReturnValueOnce(
        new Promise((resolve) => (answer = resolve)),
      );
      const refreshing = refreshLook();
      await chooseLayout("new");
      answer({ ...response, layoutId: "old" });
      await expect(refreshing).resolves.toBe(false);
      expect(getLookState().response?.layoutId).toBe("new");
    });

    it("lets the first look land when the refreshes started meanwhile fail", async () => {
      let answerFirst!: (value: unknown) => void;
      api.getLook
        .mockReturnValueOnce(new Promise((resolve) => (answerFirst = resolve)))
        .mockRejectedValue(new Error("offline"));
      const first = loadLook();
      await expect(refreshLook()).resolves.toBe(false);
      await expect(refreshLook()).resolves.toBe(false);
      answerFirst({ ...response, layoutId: "first" });
      await first;
      expect(getLookState()).toEqual({
        loaded: true,
        response: { ...response, layoutId: "first" },
      });
    });

    it("keeps a layout saved after the first look failed to load", async () => {
      api.getLook.mockRejectedValueOnce(new Error("offline"));
      await loadLook();
      expect(getLookState()).toEqual({ loaded: true, response: null });
      let answer!: (value: unknown) => void;
      api.getLook
        .mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
        .mockResolvedValueOnce({ ...response, layoutId: "new" });
      const refreshing = refreshLook();
      await chooseLayout("new");
      answer({ ...response, layoutId: "old" });
      await expect(refreshing).resolves.toBe(false);
      expect(getLookState().response).toBeNull();
      await expect(refreshLook()).resolves.toBe(true);
      expect(getLookState().response?.layoutId).toBe("new");
    });

    it("drops a reply that comes back after logout", async () => {
      let answer!: (value: unknown) => void;
      api.getLook.mockReturnValueOnce(
        new Promise((resolve) => (answer = resolve)),
      );
      const refreshing = refreshLook();
      resetLook();
      answer({ ...response, layoutId: "saved" });
      await expect(refreshing).resolves.toBe(false);
      expect(getLookState()).toEqual({ loaded: false, response: null });
    });
  });

  it("never rejects, and remembers the last layout when the server fails", async () => {
    localStorage.setItem("termix-layout", "remembered");
    api.getLook.mockRejectedValue(new Error("offline"));
    await expect(loadLook()).resolves.toBeNull();
    expect(getLookState().loaded).toBe(true);
    expect(chosenLayoutId()).toBe("remembered");
  });

  it("saves choices and asks plugins to reload for a new layout", async () => {
    api.getLook.mockResolvedValue(response);
    await loadLook();
    const changed = vi.fn();
    window.addEventListener("termix:plugins-changed", changed);
    await chooseLayout("mine");
    expect(api.saveUserLook).toHaveBeenCalledWith({ layoutId: "mine" });
    expect(chosenLayoutId()).toBe("mine");
    expect(changed).toHaveBeenCalled();
    await chooseThemeForAccount("nord");
    expect(getLookState().response?.themeId).toBe("nord");
    await chooseDefaultLook({ theme: "dracula" });
    expect(getLookState().response?.defaults.theme).toBe("dracula");
    window.removeEventListener("termix:plugins-changed", changed);
  });

  it("asks for the repair view from the address or the server", async () => {
    api.getLook.mockResolvedValue({ ...response, safeLayout: true });
    expect(safeLayoutRequested()).toBe(false);
    await loadLook();
    expect(safeLayoutRequested()).toBe(true);
    resetLook();
    window.history.replaceState(null, "", "/?safe-layout=1");
    expect(safeLayoutRequested()).toBe(true);
  });
});
