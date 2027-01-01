import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  getUserInfo: vi.fn(),
  getUserPreferences: vi.fn(),
  saveUserPreferences: vi.fn(async () => ({})),
}));
const electron = vi.hoisted(() => ({ isElectron: vi.fn(() => true) }));

vi.mock("@/api/auth-api", () => api);
vi.mock("@/api/open-tabs-api", () => api);
vi.mock("@/lib/electron", () => electron);
vi.mock("@/look/use-theme", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useTheme: () => ({}),
}));
vi.mock("@/i18n/i18n", () => ({
  changeAppLanguage: vi.fn(),
  consumeLoginLanguage: vi.fn(() => null),
}));
const health = vi.hoisted(() => new EventTarget());
vi.mock("@/lib/db-health-monitor", () => ({
  dbHealthMonitor: {
    on: (name: string, run: () => void) => health.addEventListener(name, run),
    off: (name: string, run: () => void) =>
      health.removeEventListener(name, run),
  },
}));
const toast = vi.hoisted(() => ({
  dismiss: vi.fn(),
  loading: vi.fn(),
  success: vi.fn(),
}));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/hooks/use-permissions", () => ({ resetPermissionsCache: vi.fn() }));

import {
  applyCloudPreferences,
  resolveStorageMode,
  useShellLifecycle,
} from "@/shell/controller/use-shell-lifecycle";

const cloud = {
  reopenTabsOnLogin: false,
  storageMode: "cloud",
  fontSize: "lg",
};

beforeEach(() => {
  vi.clearAllMocks();
  electron.isElectron.mockReturnValue(true);
});

describe("resolveStorageMode", () => {
  it("falls back to this device on a desktop with no linked account (#1809)", async () => {
    api.getUserInfo.mockResolvedValue({ linked: null });

    const prefs = await resolveStorageMode(cloud);

    expect(prefs.storageMode).toBe("local");
    expect(api.saveUserPreferences).toHaveBeenCalledWith({
      storageMode: "local",
    });
  });

  it("keeps cloud mode on a linked desktop", async () => {
    api.getUserInfo.mockResolvedValue({ linked: { username: "a" } });

    expect((await resolveStorageMode(cloud)).storageMode).toBe("cloud");
    expect(api.saveUserPreferences).not.toHaveBeenCalled();
  });

  it("keeps cloud mode in the browser", async () => {
    electron.isElectron.mockReturnValue(false);

    expect((await resolveStorageMode(cloud)).storageMode).toBe("cloud");
    expect(api.getUserInfo).not.toHaveBeenCalled();
  });

  it("keeps the prefs when the account can't be read", async () => {
    api.getUserInfo.mockRejectedValue(new Error("offline"));

    expect((await resolveStorageMode(cloud)).storageMode).toBe("cloud");
  });
});

describe("applyCloudPreferences: interface font", () => {
  const run = (uiFont: string | null | undefined) =>
    applyCloudPreferences({ ...cloud, uiFont }, vi.fn(), "en", null);

  it("takes the font from the synced profile", async () => {
    const { getUiFont, setUiFont } = await import("@/theme/ui-font");
    setUiFont(null, true);
    run("custom:Fira Sans");
    expect(getUiFont()).toBe("custom:Fira Sans");
    expect(localStorage.getItem("termix-ui-font")).toBe("custom:Fira Sans");
    run("");
    expect(getUiFont()).toBeNull();
    setUiFont(null, true);
  });

  it("keeps this browser's font when the profile has none", async () => {
    const { getUiFont, setUiFont } = await import("@/theme/ui-font");
    setUiFont("inter", true);
    run(null);
    run(undefined);
    expect(getUiFont()).toBe("inter");
    setUiFont(null, true);
  });
});

describe("applyCloudPreferences: synced values", () => {
  it("writes the set ones, keeps the rest and says what changed", () => {
    localStorage.setItem("pinAppRail", "false");
    const changed = vi.fn();
    window.addEventListener("showHostTagsChanged", changed);
    applyCloudPreferences(
      {
        ...cloud,
        showHostTags: false,
        confirmTabClose: true,
        hiddenRailTabs: "a,b",
        pinAppRail: null,
      },
      vi.fn(),
      "en",
      null,
    );
    window.removeEventListener("showHostTagsChanged", changed);
    expect(localStorage.getItem("showHostTags")).toBe("false");
    expect(localStorage.getItem("confirmTabClose")).toBe("true");
    expect(localStorage.getItem("hiddenRailTabs")).toBe("a,b");
    expect(localStorage.getItem("pinAppRail")).toBe("false");
    expect(changed).toHaveBeenCalledOnce();
  });
});

it("takes the connected again toast away when the server is gone again", async () => {
  api.getUserInfo.mockResolvedValue({});
  api.getUserPreferences.mockResolvedValue({});
  renderHook(() => useShellLifecycle({ onLogout: vi.fn() }));
  await act(async () => {});
  act(() => {
    health.dispatchEvent(new Event("database-connection-degraded-cleared"));
  });
  const { id } = toast.success.mock.calls[0][1] as { id: string };
  act(() => {
    health.dispatchEvent(new Event("database-connection-degraded"));
  });
  expect(toast.dismiss).toHaveBeenCalledWith(id);
});
