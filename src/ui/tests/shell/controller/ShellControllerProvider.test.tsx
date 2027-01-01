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
vi.mock("@/api/auth-api", () => api);
vi.mock("@/api/open-tabs-api", () => api);
vi.mock("@/api/ssh-host-management-api", () => api);
vi.mock("@/api/credentials-api", () => api);

import { ShellControllerProvider } from "@/shell/controller/ShellControllerProvider";
import { useShellController } from "@/shell/controller/shell-context";
import type { ShellController } from "@/shell/controller/types";
import { registerTabType, resetTabTypes } from "@/registry/tab-registry";
import { resetShellBridge } from "@/registry/shell-bridge";
import { clearClosedTabs, listClosedTabs } from "@/shell/closed-tabs";
import { markPluginsSettled, resetPluginStore } from "@/registry/plugin-store";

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
  clearClosedTabs();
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
    // Tabs like this are never saved, so there is nothing to rename there.
    expect(api.patchOpenTab).not.toHaveBeenCalled();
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

  it("opens the overview of a host that has no way to connect", async () => {
    mount();
    await waitFor(() => expect(shell).not.toBeNull());
    const host = { id: "4", name: "web", ip: "10.0.0.4" };
    act(() => shell!.tabs.connectHost(host as never));
    const { list, activeId } = shell!.tabs;
    expect(list.find((tab) => tab.id === activeId)?.type).toBe("host-overview");
  });

  it("connects an open session again after Save and connect, when it is down", async () => {
    registerTabType({ id: "shell-x", component: () => null, session: true });
    mount();
    await waitFor(() => expect(shell).not.toBeNull());
    const host = { id: "4", name: "web", ip: "10.0.0.4" };
    act(() => shell!.tabs.connectHost(host as never, "shell-x"));
    const tab = shell!.tabs.list.find((entry) => entry.type === "shell-x")!;
    let up = false;
    // What the tab says the host is when the session starts again.
    const usedIp: unknown[] = [];
    (tab.terminalRef as { current: unknown }).current = {
      isConnected: () => up,
      reconnect: () =>
        usedIp.push(
          shell!.tabs.list.find((entry) => entry.id === tab.id)?.host?.ip,
        ),
    };
    const fixed = { ...host, ip: "10.0.0.5" } as never;
    await act(async () => shell!.tabs.connectHost(fixed, "shell-x"));
    expect(usedIp).toEqual([]);
    await act(async () =>
      shell!.tabs.connectHost(fixed, "shell-x", { retry: true }),
    );
    expect(usedIp).toEqual(["10.0.0.5"]);
    up = true;
    await act(async () =>
      shell!.tabs.connectHost(fixed, "shell-x", { retry: true }),
    );
    expect(usedIp).toHaveLength(1);
    expect(shell!.tabs.list).toHaveLength(2);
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

  it("reaches a restored terminal by its tab, for the Reconnect key", async () => {
    registerTabType({
      id: "shell-x",
      component: () => null,
      persistent: true,
      session: true,
    });
    api.getUserPreferences.mockResolvedValueOnce({ reopenTabsOnLogin: true });
    api.getSSHHosts.mockResolvedValueOnce([
      { id: 4, name: "web", ip: "10.0.0.4", folder: "" },
    ]);
    api.getOpenTabs.mockResolvedValueOnce([
      { id: "a", tabType: "shell-x", hostId: 4, label: "web", tabOrder: 0 },
    ] as never);
    markPluginsSettled();
    mount();
    const restored = () =>
      shell?.tabs.list.find((tab) => tab.type === "shell-x");
    await waitFor(() => expect(restored()?.terminalRef).toBeDefined());
    const handle = { reconnect: vi.fn() };
    (restored()!.terminalRef as { current: unknown }).current = handle;
    expect(shell!.tabs.handleFor(restored()!.id)).toBe(handle);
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

  it("brings a closed tab back with its name and group", async () => {
    mount();
    await waitFor(() => expect(shell).not.toBeNull());
    let id = "";
    act(() => {
      id = shell!.tabs.openMultiInstance("notes", { data: { at: 1 } });
    });
    act(() => shell!.tabs.setGroup(id, "ops"));
    // A hostless page is only remembered when it holds a session.
    registerTabType({
      id: "notes",
      component: () => null,
      hostless: true,
      multiInstance: true,
      session: true,
    });
    await act(async () => {
      await shell!.tabs.close(id);
    });
    expect(listClosedTabs()).toHaveLength(1);
    await act(async () => {
      shell!.tabs.reopenClosed();
    });
    const back = shell!.tabs.list.find((tab) => tab.type === "notes");
    expect(back).toMatchObject({ group: "ops", data: { at: 1 } });
    expect(shell!.tabs.activeId).toBe(back!.id);
    expect(listClosedTabs()).toEqual([]);
  });

  it("keeps a group together and saves it with the order", async () => {
    registerTabType({
      id: "notes",
      component: () => null,
      hostless: true,
      multiInstance: true,
      session: true,
      persistent: true,
    });
    markPluginsSettled();
    mount();
    await waitFor(() => expect(shell?.tabs.ready).toBe(true));
    const ids: string[] = [];
    for (let i = 0; i < 3; i++)
      act(() => {
        ids.push(shell!.tabs.openMultiInstance("notes", { data: { at: i } }));
      });
    act(() => shell!.tabs.setGroup(ids[0], "prod"));
    act(() => shell!.tabs.setGroup(ids[2], "prod"));
    expect(shell!.tabs.list.map((tab) => tab.id)).toEqual([
      "dashboard",
      ids[0],
      ids[2],
      ids[1],
    ]);
    const saved = shell!.tabs.list[2].instanceId;
    await waitFor(() =>
      expect(api.patchOpenTab).toHaveBeenCalledWith(saved, {
        tabOrder: 1,
        tabGroup: "prod",
      }),
    );
    act(() => shell!.tabs.setGroup(ids[2], null));
    expect(shell!.tabs.list[2].group).toBeUndefined();
  });

  it("reopens a host terminal in the folder its shell was in", async () => {
    registerTabType({ id: "terminal", component: () => null, session: true });
    api.getSSHHosts.mockResolvedValue([
      { id: 5, name: "web", ip: "10.0.0.5", username: "root", port: 22 },
    ]);
    mount();
    await waitFor(() => expect(shell?.hosts.list).toHaveLength(1));
    const host = shell!.hosts.list[0];
    let id = "";
    act(() => {
      id = shell!.tabs.open(host, "terminal");
    });
    const tab = shell!.tabs.list.find((t) => t.id === id)!;
    (tab.terminalRef as { current: unknown }).current = {
      shellFolder: () => "/var/log",
    };
    await act(async () => {
      await shell!.tabs.close(id);
    });
    await act(async () => {
      shell!.tabs.reopenClosed();
    });
    const back = shell!.tabs.list.find((t) => t.type === "terminal")!;
    expect(back.data).toEqual({ initialPath: "/var/log" });
    expect(back.label).toBe("web");
    expect(back.instanceId).not.toBe(tab.instanceId);
  });

  it("renames the tabs of a renamed host, but not a name the user gave", async () => {
    registerTabType({ id: "terminal", component: () => null, session: true });
    const web = { id: 5, ip: "10.0.0.5", username: "root", port: 22 };
    api.getSSHHosts.mockResolvedValue([{ ...web, name: "web" }]);
    mount();
    await waitFor(() => expect(shell?.hosts.list).toHaveLength(1));
    const ids: string[] = [];
    for (let i = 0; i < 3; i++)
      act(() => {
        ids.push(
          shell!.tabs.open(shell!.hosts.list[0], "terminal", undefined, {
            forceNewTab: true,
          })!,
        );
      });
    act(() => shell!.tabs.rename(ids[2], "mine"));
    api.getSSHHosts.mockResolvedValue([{ ...web, name: "web-2" }]);
    await act(async () => {
      window.dispatchEvent(new CustomEvent("termix:hosts-changed"));
    });
    const labels = () =>
      ids.map((id) => shell!.tabs.list.find((tab) => tab.id === id)!.label);
    await waitFor(() =>
      expect(labels()).toEqual(["web-2 (1)", "web-2 (2)", "mine"]),
    );
  });

  it("takes back a session the server still holds", async () => {
    registerTabType({ id: "terminal", component: () => null, session: true });
    api.getSSHHosts.mockResolvedValue([
      { id: 5, name: "web", ip: "10.0.0.5", username: "root", port: 22 },
    ]);
    mount();
    await waitFor(() => expect(shell?.hosts.list).toHaveLength(1));
    let id = "";
    act(() => {
      id = shell!.tabs.open(shell!.hosts.list[0], "terminal");
    });
    const tab = shell!.tabs.list.find((t) => t.id === id)!;
    await act(async () => {
      await shell!.tabs.close(id);
    });
    api.getActiveSessions.mockResolvedValue([
      {
        sessionId: "s-9",
        hostId: 5,
        tabInstanceId: tab.instanceId,
        isConnected: false,
      },
    ] as never);
    await act(async () => {
      shell!.tabs.reopenClosed();
    });
    const back = shell!.tabs.list.find((t) => t.type === "terminal")!;
    expect(back.instanceId).toBe(tab.instanceId);
    expect(back.restoredSessionId).toBe("s-9");
  });

  it("moves a terminal to its own window and takes it back", async () => {
    registerTabType({ id: "terminal", component: () => null, session: true });
    api.getSSHHosts.mockResolvedValue([
      { id: 5, name: "web", ip: "10.0.0.5", username: "root", port: 22 },
    ]);
    api.getActiveSessions.mockResolvedValue([]);
    const child = { closed: false, close: vi.fn() };
    const opened = vi
      .spyOn(window, "open")
      .mockReturnValue(child as unknown as Window);
    mount();
    await waitFor(() => expect(shell?.hosts.list).toHaveLength(1));
    let id = "";
    act(() => {
      id = shell!.tabs.open(shell!.hosts.list[0], "terminal");
    });
    const tab = shell!.tabs.list.find((t) => t.id === id)!;
    const disconnect = vi.fn();
    (tab.terminalRef as { current: unknown }).current = {
      disconnect,
      getShareTarget: () => ({
        hostId: 5,
        sessionId: "s-3",
        tabInstanceId: tab.instanceId,
      }),
    };
    api.deleteOpenTab.mockClear();

    act(() => shell!.tabs.moveToWindow(id));
    expect(shell!.tabs.list.some((t) => t.type === "terminal")).toBe(false);
    expect(disconnect).not.toHaveBeenCalled();
    expect(api.deleteOpenTab).not.toHaveBeenCalled();

    child.closed = true;
    await waitFor(() =>
      expect(shell!.tabs.list.some((t) => t.type === "terminal")).toBe(true),
    );
    const back = shell!.tabs.list.find((t) => t.type === "terminal")!;
    expect(back.instanceId).toBe(tab.instanceId);
    expect(back.restoredSessionId).toBe("s-3");
    opened.mockRestore();
  });
});
