import { render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const shell = vi.hoisted(() => ({ value: null as unknown }));
const push = vi.hoisted(() => ({
  refreshBrowserAlerts: vi.fn(async () => {}),
}));
const actions = vi.hoisted(() => ({
  list: [] as { id: string }[],
  invoke: vi.fn(async () => {}),
}));
const wake = vi.hoisted(() => vi.fn());

vi.mock("@/shell/controller/shell-context", () => ({
  useShellController: () => shell.value,
}));
vi.mock("@/lib/browser-push", () => push);
vi.mock("@/shell/action-registry", () => ({
  listActions: () => actions.list,
  invokeAction: actions.invoke,
}));
vi.mock("@/lib/wake-lock", () => ({ useWakeLock: wake }));

import DeviceExtras from "@/shell/DeviceExtras";

const HOST = { id: "5", name: "box" };

function fakeShell(tabs: unknown[] = [], activeId = "") {
  const value = {
    pluginsSettled: true,
    hosts: { loaded: true, list: [HOST] },
    tabs: {
      ready: true,
      list: tabs,
      activeId,
      openSingleton: vi.fn(),
      connectHost: vi.fn(),
    },
    callbacks: { openRailView: vi.fn() },
  };
  shell.value = value;
  return value;
}

const link = (open: string, alert?: number) =>
  sessionStorage.setItem("termix.openLink", JSON.stringify({ open, alert }));

afterEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  actions.list = [];
  vi.clearAllMocks();
  delete (navigator as { serviceWorker?: unknown }).serviceWorker;
});

describe("what the device asks of the app", () => {
  it("keeps the screen on only with a session open", () => {
    fakeShell([{ id: "a", type: "settings" }]);
    render(<DeviceExtras />).unmount();
    expect(wake).toHaveBeenLastCalledWith(false);
    fakeShell([{ id: "b", type: "terminal", host: HOST }]);
    render(<DeviceExtras />).unmount();
    expect(wake).toHaveBeenLastCalledWith(true);
    fakeShell([{ id: "c", type: "local-terminal" }]);
    render(<DeviceExtras />);
    expect(wake).toHaveBeenLastCalledWith(true);
  });

  it("opens the Hosts and Quick Connect shortcuts", () => {
    for (const place of ["hosts", "quick-connect"]) {
      const value = fakeShell();
      link(place);
      render(<DeviceExtras />).unmount();
      expect(value.tabs.openSingleton).toHaveBeenCalledWith(place);
    }
  });

  it("connects the last host used, or shows the hosts", () => {
    let value = fakeShell();
    link("last-host");
    render(<DeviceExtras />).unmount();
    expect(value.tabs.openSingleton).toHaveBeenCalledWith("hosts");

    fakeShell([{ id: "t", type: "terminal", host: HOST }], "t");
    render(<DeviceExtras />).unmount();
    value = fakeShell();
    link("last-host");
    render(<DeviceExtras />).unmount();
    expect(value.tabs.connectHost).toHaveBeenCalledWith(HOST);
  });

  it("shows a tapped alert, at launch and while open", async () => {
    let listener: ((event: unknown) => void) | null = null;
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: {
        addEventListener: (_: string, fn: (event: unknown) => void) => {
          listener = fn;
        },
        removeEventListener: vi.fn(),
      },
    });
    actions.list = [{ id: "alerts.show" }];
    const value = fakeShell();
    link("alerts", 12);
    const view = render(<DeviceExtras />);
    expect(actions.invoke).toHaveBeenCalledWith("alerts.show", 12);
    listener!({ data: { type: "termix:open", open: "alerts" } });
    expect(value.callbacks.openRailView).toHaveBeenCalledWith("alerts");
    await waitFor(() => expect(push.refreshBrowserAlerts).toHaveBeenCalled());
    view.unmount();
  });
});
