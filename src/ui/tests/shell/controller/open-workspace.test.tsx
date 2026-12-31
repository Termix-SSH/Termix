import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, waitFor } from "@testing-library/react";

const api = vi.hoisted(() => ({
  getUserInfo: vi.fn(async () => ({ is_admin: true })),
  getUserPreferences: vi.fn(async () => ({ reopenTabsOnLogin: false })),
  saveUserPreferences: vi.fn(async () => {}),
  getSSHHosts: vi.fn(async () => [
    { id: 4, name: "web", ip: "10.0.0.4", folder: "", syncId: "sync-web" },
    { id: 5, name: "db", ip: "10.0.0.5", folder: "", syncId: "sync-db" },
  ]),
  getSSHFolders: vi.fn(async () => []),
  getOpenTabs: vi.fn(async () => []),
  getActiveSessions: vi.fn(async () => []),
  addOpenTab: vi.fn(async () => {}),
  deleteOpenTab: vi.fn(async () => {}),
  patchOpenTab: vi.fn(async () => {}),
}));
vi.mock("@/api/auth-api", () => api);
vi.mock("@/api/open-tabs-api", () => api);
vi.mock("@/api/ssh-host-management-api", () => api);
vi.mock("@/api/credentials-api", () => api);

import { ShellControllerProvider } from "@/shell/controller/ShellControllerProvider";
import { useShellController } from "@/shell/controller/shell-context";
import type { ShellController } from "@/shell/controller/types";
import { registerTabType, resetTabTypes } from "@/registry/tab-registry";
import {
  captureWorkspace,
  openWorkspace,
  resetShellBridge,
} from "@/registry/shell-bridge";
import { clearClosedTabs } from "@/shell/closed-tabs";
import { listPanes } from "@/shell/split/split-tree";
import { markPluginsSettled, resetPluginStore } from "@/registry/plugin-store";
import type { Tab } from "@/types/ui-types";

let shell: ShellController | null = null;
function Capture() {
  shell = useShellController();
  return null;
}

beforeEach(async () => {
  localStorage.clear();
  registerTabType({
    id: "terminal",
    component: () => null,
    persistent: true,
    requiresHost: true,
    session: true,
  });
  markPluginsSettled();
  render(
    <ShellControllerProvider username="ada" onLogout={vi.fn()}>
      <Capture />
    </ShellControllerProvider>,
  );
  await waitFor(() => expect(shell?.tabs.ready).toBe(true));
});

afterEach(() => {
  cleanup();
  resetTabTypes();
  resetShellBridge();
  resetPluginStore();
  clearClosedTabs();
  shell = null;
});

const terminals = () =>
  shell!.tabs.list.filter((tab) => tab.type === "terminal");
const host = (id: string) =>
  shell!.hosts.list.find((entry) => String(entry.id) === id)!;
const handleOf = (tab: Tab, handle: object) => {
  (tab.terminalRef as { current: unknown }).current = handle;
};

/** Two terminals of a group side by side, the first in /var/log. */
async function openPair() {
  act(() => void shell!.tabs.open(host("4"), "terminal"));
  act(() => void shell!.tabs.open(host("5"), "terminal"));
  const [web, db] = terminals();
  act(() => shell!.tabs.setGroup(web.id, "Prod"));
  act(() => shell!.tabs.setActive(web.id));
  act(() => shell!.split.handleAction({ kind: "splitActive", edge: "right" }));
  const split = shell!.split.active!;
  const empty = listPanes(split.split.root).find((pane) => !pane.tabId)!;
  act(() =>
    shell!.split.handleAction({
      kind: "addToPane",
      splitTabId: split.id,
      paneId: empty.id,
      tabId: db.id,
    }),
  );
  handleOf(terminals()[0], { folderToSave: async () => "/var/log" });
}

describe("a saved workspace in the shell", () => {
  it("comes back with its split, group and folder", async () => {
    await openPair();
    const captured = await captureWorkspace();
    expect(captured?.skipped).toEqual([]);
    const before = terminals().map((tab) => tab.id);

    let opened: unknown;
    await act(async () => {
      opened = await openWorkspace(captured!.payload, {
        name: "Pair",
        replace: true,
      });
    });
    expect(opened).toEqual({ skipped: [] });
    const now = terminals();
    expect(now.map((tab) => tab.label)).toEqual(["web", "db"]);
    expect(now.some((tab) => before.includes(tab.id))).toBe(false);
    expect(now[0].data).toEqual({ initialPath: "/var/log" });
    expect(shell!.tabs.list.some((tab) => tab.group === "Prod")).toBe(true);
    const split = shell!.split.active!;
    expect(shell!.tabs.activeId).toBe(split.id);
    expect(listPanes(split.split.root).map((pane) => pane.tabId)).toEqual(
      now.map((tab) => tab.id),
    );
  });

  it("adds to what is open", async () => {
    act(() => void shell!.tabs.open(host("4"), "terminal"));
    const first = terminals()[0].id;
    const captured = await captureWorkspace();
    await act(async () => {
      await openWorkspace(captured!.payload, { name: "One", replace: false });
    });
    expect(terminals()).toHaveLength(2);
    expect(terminals()[0].id).toBe(first);
    expect(shell!.tabs.activeId).toBe(terminals()[1].id);
  });

  it("opens the rest when a host or a tab type is gone, and names them", async () => {
    act(() => void shell!.tabs.open(host("4"), "terminal"));
    const { payload } = (await captureWorkspace())!;
    const saved = payload.tabs[0];
    const more = [
      { ...saved, slotId: "x", hostSyncId: "gone", hostNameSnapshot: "old-1" },
      { ...saved, slotId: "y", type: "notes", label: "Notes" },
    ];
    let opened: unknown;
    await act(async () => {
      opened = await openWorkspace(
        { ...payload, tabs: [...more, saved], activeSlotId: "x" },
        { name: "Mixed", replace: true },
      );
    });
    expect(opened).toEqual({ skipped: ["Notes", "old-1"] });
    expect(terminals().map((tab) => tab.label)).toEqual(["web"]);
    expect(shell!.tabs.activeId).toBe(terminals()[0].id);
  });

  it("leaves everything open when a tab won't close", async () => {
    act(() => void shell!.tabs.open(host("4"), "terminal"));
    const captured = await captureWorkspace();
    handleOf(terminals()[0], { confirmClose: async () => false });
    const before = shell!.tabs.list;
    await act(async () => {
      expect(
        await openWorkspace(captured!.payload, { name: "A", replace: true }),
      ).toBeNull();
    });
    expect(shell!.tabs.list).toEqual(before);
  });

  it("asks once before live sessions end, and stays on a no", async () => {
    act(() => void shell!.tabs.open(host("4"), "terminal"));
    act(() => void shell!.tabs.open(host("5"), "terminal"));
    const captured = await captureWorkspace();
    for (const tab of terminals()) handleOf(tab, { isConnected: () => true });
    const ask = vi.fn(async () => false);
    shell!.confirmRef.current = ask;
    const before = shell!.tabs.list;
    const open = () =>
      openWorkspace(captured!.payload, { name: "A", replace: true });
    await act(async () => expect(await open()).toBeNull());
    expect(shell!.tabs.list).toEqual(before);
    ask.mockResolvedValue(true);
    await act(async () => expect(await open()).not.toBeNull());
    expect(ask).toHaveBeenCalledTimes(2);
    expect(terminals()).toHaveLength(2);
    expect(terminals()[0].id).not.toBe(before[1].id);
  });
});
