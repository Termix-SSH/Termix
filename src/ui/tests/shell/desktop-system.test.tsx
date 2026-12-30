import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const shell = vi.hoisted(() => ({
  pluginsSettled: true,
  callbacks: { openRailView: vi.fn() },
  hosts: {
    loaded: true,
    list: [
      { id: 1, name: "web", pin: true },
      { id: 2, name: "", ip: "10.0.0.2" },
    ],
  },
  tabs: {
    ready: true,
    list: [] as unknown[],
    terminalTabs: [] as { id: string }[],
    targetTerminal: undefined as { id: string } | undefined,
    setActive: vi.fn(),
    openSingleton: vi.fn(),
    connectHost: vi.fn(),
  },
}));
const toasts = vi.hoisted(() => Object.assign(vi.fn(), { error: vi.fn() }));

vi.mock("@/shell/controller/shell-context", async () => ({
  ...(await import("./mock-shell")).mockShellContext(() => shell),
}));
vi.mock("sonner", () => ({ toast: toasts }));
vi.mock("@/api/dashboard-api", () => ({
  getRecentActivity: vi.fn(async () => [{ hostId: 2 }, { hostId: 1 }]),
}));

import DesktopSystem from "@/shell/DesktopSystem";
import { resetDeepLinks } from "@/lib/deep-links";

let push: (link: unknown) => void;
const system = { setHosts: vi.fn(), setTexts: vi.fn() };

beforeEach(() => {
  vi.useFakeTimers();
  (window as { electronAPI?: unknown }).electronAPI = {
    system,
    onDeepLink: async (callback: (link: unknown) => void) => {
      push = callback;
      return [];
    },
  };
});

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
  resetDeepLinks();
  delete (window as { electronAPI?: unknown }).electronAPI;
});

describe("what the desktop app is told and asks for", () => {
  it("sends the texts and the hosts, and takes them back on sign out", async () => {
    const view = render(<DesktopSystem />);
    expect(system.setTexts).toHaveBeenCalled();
    await act(() => vi.advanceTimersByTimeAsync(3000));
    expect(system.setHosts).toHaveBeenCalledWith([
      { id: 1, name: "web", pinned: true },
      { id: 2, name: "10.0.0.2", pinned: false },
    ]);
    view.unmount();
    expect(system.setHosts).toHaveBeenLastCalledWith([]);
  });

  it("opens alerts, a terminal and a linked server's alert", async () => {
    render(<DesktopSystem />);
    await act(async () => {});

    act(() => push({ action: "alerts" }));
    expect(shell.callbacks.openRailView).toHaveBeenCalledWith("alerts");

    act(() => push({ action: "terminal" }));
    expect(shell.tabs.openSingleton).toHaveBeenCalledWith("local-terminal");
    shell.tabs.terminalTabs = [{ id: "a" }, { id: "b" }];
    act(() => push({ action: "terminal" }));
    expect(shell.tabs.setActive).toHaveBeenCalledWith("b");

    const alert = { action: "alert", title: "Down", body: "", hostId: 2 };
    act(() => push({ ...alert, severity: "critical" }));
    expect(toasts.error).toHaveBeenCalledWith(
      "Down",
      expect.objectContaining({ duration: Infinity }),
    );
    toasts.error.mock.calls[0][1].action.onClick();
    expect(shell.tabs.connectHost).toHaveBeenCalledWith(shell.hosts.list[1]);
    act(() => push({ ...alert, severity: "warning", hostId: null }));
    expect(toasts.mock.calls[0][1].action).toBeUndefined();
  });
});
