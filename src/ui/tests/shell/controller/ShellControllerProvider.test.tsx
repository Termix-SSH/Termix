import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, waitFor } from "@testing-library/react";

const api = vi.hoisted(() => ({
  getUserInfo: vi.fn(async () => ({ is_admin: true })),
  getUserPreferences: vi.fn(async () => ({ reopenTabsOnLogin: false })),
  saveUserPreferences: vi.fn(async () => {}),
  getSSHHosts: vi.fn(async () => [] as unknown[]),
  getSSHFolders: vi.fn(async () => []),
  getOpenTabs: vi.fn(async () => []),
  getActiveSessions: vi.fn(async () => []),
  addOpenTab: vi.fn(async () => {}),
  deleteOpenTab: vi.fn(async () => {}),
  patchOpenTab: vi.fn(async () => {}),
  createSSHHost: vi.fn(async () => ({})),
}));
vi.mock("@/main-axios", () => api);

import {
  ShellControllerProvider,
  useShellController,
} from "@/shell/controller/ShellControllerProvider";
import type { ShellController } from "@/shell/controller/types";
import { registerTabType, resetTabTypes } from "@/shell/tab-registry";
import { resetShellBridge } from "@/plugin-host/shell-bridge";
import {
  markPluginsSettled,
  resetPluginStore,
} from "@/plugin-host/plugin-store";

let shell: ShellController | null = null;
function Capture() {
  shell = useShellController();
  return null;
}

const logout = vi.fn();

function mount() {
  return render(
    <ShellControllerProvider username="ada" onLogout={logout}>
      <Capture />
    </ShellControllerProvider>,
  );
}

beforeEach(() => {
  localStorage.clear();
  shell = null;
  logout.mockClear();
  registerTabType({
    id: "notes",
    component: () => null,
    hostless: true,
    multiInstance: true,
  });
});

afterEach(() => {
  cleanup();
  resetTabTypes();
  resetShellBridge();
  resetPluginStore();
});

describe("ShellControllerProvider", () => {
  it("starts on the dashboard and knows the user", async () => {
    mount();
    await waitFor(() => expect(shell?.isAdmin).toBe(true));
    expect(shell!.username).toBe("ada");
    expect(shell!.tabs.list.map((tab) => tab.id)).toEqual(["dashboard"]);
    expect(shell!.tabs.activeId).toBe("dashboard");
  });

  it("opens, renames and closes tabs, back to the dashboard", async () => {
    mount();
    await waitFor(() => expect(shell).not.toBeNull());
    let id = "";
    act(() => {
      id = shell!.tabs.openMultiInstance("notes");
    });
    expect(shell!.tabs.activeId).toBe(id);
    act(() => shell!.tabs.rename(id, "Mine"));
    expect(shell!.tabs.list.find((tab) => tab.id === id)?.label).toBe("Mine");
    await act(async () => {
      await shell!.tabs.close(id);
    });
    expect(shell!.tabs.list.map((tab) => tab.id)).toEqual(["dashboard"]);
    expect(shell!.tabs.activeId).toBe("dashboard");
  });

  it("delivers navigation data to the same page for a host", async () => {
    registerTabType({ id: "tools", component: () => null, reuseByHost: true });
    mount();
    await waitFor(() => expect(shell).not.toBeNull());
    const host = { id: "4", name: "web" } as never;
    act(() => {
      shell!.tabs.open(host, "tools");
    });
    const id = shell!.tabs.activeId;
    act(() => {
      shell!.tabs.open(host, "tools", undefined, {
        data: { section: "files" },
      });
    });
    expect(shell!.tabs.activeId).toBe(id);
    expect(shell!.tabs.list.find((tab) => tab.id === id)?.data).toEqual({
      section: "files",
    });
  });

  it("saves each host tab with the label it shows", async () => {
    registerTabType({ id: "shell-x", component: () => null, persistent: true });
    mount();
    await waitFor(() => expect(shell).not.toBeNull());
    const host = { id: "4", name: "web" } as never;
    act(() => {
      shell!.tabs.open(host, "shell-x", undefined, { forceNewTab: true });
    });
    act(() => {
      shell!.tabs.open(host, "shell-x", undefined, { forceNewTab: true });
    });
    act(() => {
      shell!.tabs.open(host, "shell-x", undefined, {
        forceNewTab: true,
        label: "Logs",
      });
    });
    const saved = api.addOpenTab.mock.calls.map(
      (call) => (call as unknown as [{ label: string }])[0].label,
    );
    expect(saved).toEqual(["web", "web (2)", "Logs"]);
    expect(shell!.tabs.list.map((tab) => tab.label)).toEqual([
      expect.any(String),
      "web (1)",
      "web (2)",
      "Logs",
    ]);
  });

  it("gives restored tabs their own ids even when their saved order matches", async () => {
    registerTabType({ id: "shell-x", component: () => null, persistent: true });
    api.getUserPreferences.mockResolvedValueOnce({ reopenTabsOnLogin: true });
    api.getSSHHosts.mockResolvedValueOnce([
      { id: 4, name: "web", ip: "10.0.0.4", folder: "" },
    ]);
    api.getOpenTabs.mockResolvedValueOnce([
      { id: "a", tabType: "shell-x", hostId: 4, label: "web", tabOrder: 0 },
      { id: "b", tabType: "shell-x", hostId: 4, label: "web", tabOrder: 0 },
    ] as never);
    markPluginsSettled();
    mount();
    await waitFor(() =>
      expect(
        shell?.tabs.list.filter((tab) => tab.type === "shell-x"),
      ).toHaveLength(2),
    );
    const restored = shell!.tabs.list.filter((tab) => tab.type === "shell-x");
    expect(new Set(restored.map((tab) => tab.id)).size).toBe(2);
    expect(restored.map((tab) => tab.instanceId)).toEqual(["a", "b"]);
  });

  it("keeps only tabs still running on the server when not reopening", async () => {
    registerTabType({ id: "shell-x", component: () => null, persistent: true });
    api.getSSHHosts.mockResolvedValueOnce([
      { id: 4, name: "web", ip: "10.0.0.4", folder: "" },
    ]);
    api.getOpenTabs.mockResolvedValueOnce([
      { id: "live", tabType: "shell-x", hostId: 4, label: "web", tabOrder: 0 },
      { id: "dead", tabType: "shell-x", hostId: 4, label: "web", tabOrder: 1 },
      { id: "page", tabType: "notes", hostId: null, label: "N", tabOrder: 2 },
    ] as never);
    api.getActiveSessions.mockResolvedValueOnce([
      { sessionId: "s1", hostId: 4, tabInstanceId: "live" },
    ] as never);
    api.deleteOpenTab.mockClear();
    markPluginsSettled();
    mount();
    await waitFor(() =>
      expect(shell?.tabs.background.map((record) => record.id)).toEqual([
        "live",
      ]),
    );
    expect(
      api.deleteOpenTab.mock.calls.map((call) => (call as unknown[])[0]),
    ).toEqual(["dead", "page"]);
    expect(shell!.tabs.list.map((tab) => tab.id)).toEqual(["dashboard"]);
  });

  it("names a singleton tab with the label a plugin passes", async () => {
    registerTabType({ id: "ops", component: () => null, singleton: true });
    mount();
    await waitFor(() => expect(shell).not.toBeNull());
    act(() => {
      shell!.callbacks.openSingletonTab("ops", { label: "Operations" });
    });
    expect(shell!.tabs.list.find((tab) => tab.id === "ops")?.label).toBe(
      "Operations",
    );
  });

  it("opens the settings singleton once and passes the section on", async () => {
    mount();
    await waitFor(() => expect(shell).not.toBeNull());
    act(() => {
      shell!.tabs.openSingleton("settings");
    });
    act(() => {
      shell!.tabs.openSingleton("admin-settings");
    });
    const settings = shell!.tabs.list.filter((tab) => tab.id === "settings");
    expect(settings).toHaveLength(1);
    expect(settings[0].data).toMatchObject({ section: "admin-general" });
  });

  it("toggles the palette from the keyboard and the controller", async () => {
    mount();
    await waitFor(() => expect(shell).not.toBeNull());
    act(() => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "k", code: "KeyK", ctrlKey: true }),
      );
    });
    expect(shell!.palette.isOpen).toBe(true);
    act(() => shell!.palette.close());
    expect(shell!.palette.isOpen).toBe(false);
  });
  it("logs out on the logout event", async () => {
    mount();
    await waitFor(() => expect(shell).not.toBeNull());
    act(() => {
      window.dispatchEvent(
        new CustomEvent("termix:logout", { detail: { manual: true } }),
      );
    });
    expect(logout).toHaveBeenCalledWith({ manual: true });
  });

  it("splits the active tab and closes the split", async () => {
    mount();
    await waitFor(() => expect(shell).not.toBeNull());
    let id = "";
    act(() => {
      id = shell!.tabs.openMultiInstance("notes");
    });
    act(() =>
      shell!.split.handleAction({ kind: "splitActive", edge: "right" }),
    );
    expect(shell!.split.active).not.toBeNull();
    expect(shell!.split.paneIdByTabId.has(id)).toBe(true);
    const splitId = shell!.split.active!.id;
    act(() =>
      shell!.split.handleAction({ kind: "unsplit", splitTabId: splitId }),
    );
    expect(shell!.split.active).toBeNull();
    expect(shell!.tabs.activeId).toBe(id);
  });
});
