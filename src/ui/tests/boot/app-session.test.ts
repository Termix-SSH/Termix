import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  pluginsBooted: vi.fn(() => new Promise<void>(() => {})),
  getSSHHosts: vi.fn(),
  getSSHFolders: vi.fn(),
  invalidateHosts: vi.fn(),
  forgetUiPreferences: vi.fn(),
  resetPlugins: vi.fn(),
  waitForEmbeddedPlugins: vi.fn(),
}));

vi.mock("@/lib/embedded-server-status", () => ({
  getEmbeddedServerFailure: vi.fn(),
  waitForEmbeddedPlugins: m.waitForEmbeddedPlugins,
}));
vi.mock("@/plugin-host/loader", () => ({
  pluginsBooted: m.pluginsBooted,
  startPluginRuntime: () => Promise.resolve(),
  stopPluginRuntime: () => Promise.resolve(),
}));
vi.mock("@/plugin-host/plugin-store", () => ({
  settledPromise: () => Promise.resolve(),
}));
vi.mock("@/plugin-host/shell-bridge", () => ({ resetShellBridge: vi.fn() }));
vi.mock("@/look/theme-choice", () => ({
  loadLook: () => Promise.resolve(),
  refreshLook: () => Promise.resolve(true),
  resetLook: vi.fn(),
}));
vi.mock("@/hooks/use-permissions", () => ({
  preloadPermissions: () => Promise.resolve(),
}));
vi.mock("@/api/open-tabs-api", () => ({
  getUserPreferences: () => Promise.resolve({}),
}));
vi.mock("@/api/ui-preferences-api", () => ({
  getUiPreferences: () => Promise.resolve({ layout: "x" }),
  forgetUiPreferences: m.forgetUiPreferences,
}));
vi.mock("@/api/ssh-host-management-api", () => ({
  getSSHHosts: m.getSSHHosts,
}));
vi.mock("@/api/credentials-api", () => ({ getSSHFolders: m.getSSHFolders }));
vi.mock("@/lib/hosts-request-cache", () => ({
  invalidateHostsAndStatusCaches: m.invalidateHosts,
}));
vi.mock("@/hooks/use-installed-plugins", () => ({
  resetInstalledPluginsCache: m.resetPlugins,
}));

const { loadApp, endAppSession } = await import("@/boot/app-session");

beforeEach(() => {
  vi.clearAllMocks();
  m.waitForEmbeddedPlugins.mockResolvedValue("listed");
  m.getSSHHosts.mockResolvedValue([]);
  m.getSSHFolders.mockResolvedValue([]);
});

describe("app session", () => {
  it("reads hosts and folders while the rest of the app loads", async () => {
    expect(await loadApp()).toEqual({ layout: "x" });
    expect(m.getSSHHosts).toHaveBeenCalledTimes(1);
    expect(m.getSSHFolders).toHaveBeenCalledTimes(1);
  });

  it("opens while community plugin frames are starting", async () => {
    expect(await loadApp()).toEqual({ layout: "x" });
    expect(m.pluginsBooted).not.toHaveBeenCalled();
  });

  it("still opens when the early host read fails", async () => {
    m.getSSHHosts.mockRejectedValue(new Error("down"));
    m.getSSHFolders.mockRejectedValue(new Error("down"));
    expect(await loadApp()).toEqual({ layout: "x" });
  });

  it("forgets what it read for the last user at sign out", () => {
    endAppSession();
    expect(m.invalidateHosts).toHaveBeenCalled();
    expect(m.forgetUiPreferences).toHaveBeenCalled();
    expect(m.resetPlugins).toHaveBeenCalled();
  });
});
