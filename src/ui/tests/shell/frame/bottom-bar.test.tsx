import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";

const m = vi.hoisted(() => ({
  isAdmin: false,
  isElectron: false,
  activeId: "",
  list: [] as Record<string, unknown>[],
  handles: {} as Record<string, Record<string, unknown>>,
  hosts: [] as { id: number; name: string }[],
  offline: new Set<number>(),
  version: { status: "up_to_date" } as Record<string, unknown>,
  setActive: vi.fn(),
  close: vi.fn(),
  open: vi.fn(),
  background: [] as Record<string, unknown>[],
  sessions: [] as Record<string, unknown>[],
}));

vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) =>
      opts ? `${key} ${JSON.stringify(opts)}` : key,
  }),
}));
vi.mock("@/shell/controller/shell-context", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ...(await import("../mock-shell")).mockShellContext(() => ({
    isAdmin: m.isAdmin,
    isElectron: m.isElectron,
    hosts: { list: m.hosts },
    callbacks: { openRailView: vi.fn() },
    tabs: {
      list: m.list,
      activeId: m.activeId,
      handleFor: (id: string) => m.handles[id] ?? null,
      setActive: m.setActive,
      close: m.close,
      open: m.open,
      openSingleton: vi.fn(),
      background: m.background,
      setBackground: vi.fn(),
      targetTerminal: null,
    },
  })),
}));
vi.mock("@/lib/server-status", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useServerStatus: () => ({
    getStatus: (id: number) => (m.offline.has(id) ? "offline" : "online"),
  }),
}));
vi.mock("@/features/sync/sync/use-sync-status", () => ({
  useSyncTone: () => "ok",
}));
vi.mock("@/shell/frame/JobsButton", () => ({
  JobsButton: ({ phone }: { phone?: boolean }) =>
    phone ? <span>phone jobs</span> : null,
}));
vi.mock("@/features/tunnels/api", () => ({
  subscribeTunnelStatuses: () => () => {},
}));
vi.mock("@/api/system-status-api", () => ({
  getVersionInfo: vi.fn(async () => m.version),
  releaseUrlFrom: () => "https://example.invalid/release",
}));
vi.mock("@/shell/ActionSlot", () => ({ ComponentSlot: () => null }));
vi.mock("@/api/open-tabs-api", () => ({
  getActiveSessions: vi.fn(async () => m.sessions),
}));
vi.mock("@/api/ui-preferences-api", () => ({
  getUiPreferences: vi.fn(async () => ({})),
  saveUiPreferences: vi.fn(async () => undefined),
}));

import { BottomBar } from "@/shell/frame/BottomBar";

const host = { id: 1, name: "nas", ip: "10.0.0.5" };

function terminal(id: string, delay?: number, connected = true) {
  m.list.push({ id, instanceId: id, type: "terminal", label: id, host });
  m.handles[id] = {
    isConnected: async () => connected,
    connectedSince: async () => 1_000,
    delay: async () => delay,
    disconnect: vi.fn(),
  };
}

beforeEach(() => {
  m.isAdmin = false;
  m.isElectron = false;
  m.activeId = "";
  m.list = [];
  m.handles = {};
  m.background = [];
  m.sessions = [];
  m.hosts = [];
  m.offline = new Set();
  m.version = { status: "up_to_date" };
  m.setActive.mockReset();
  m.close.mockReset();
});

describe("BottomBar", () => {
  it("shows nothing when nothing runs", () => {
    const { container } = render(<BottomBar phone={false} />);
    expect(container.querySelectorAll("button")).toHaveLength(0);
  });

  it("shows the host in front with its delay", async () => {
    terminal("t1", 12);
    m.activeId = "t1";
    render(<BottomBar phone={false} />);
    const button = await screen.findByText(/frame\.delayMs/);
    expect(button.textContent).toContain("nas");
    expect(button.textContent).toContain('{"ms":12}');
    expect(button.closest("button")?.dataset.tone).toBeUndefined();
  });

  it("opens one menu look: facts in a column, then actions with icons", async () => {
    terminal("t1", 12);
    m.handles.t1.reconnect = vi.fn();
    m.activeId = "t1";
    render(<BottomBar phone={false} />);
    fireEvent.click(await screen.findByText(/frame\.delayMs/));
    const menu = await screen.findByRole("dialog", { name: "nas" });
    expect(menu.dataset.slot).toBe("bar-menu");
    const facts = [...menu.querySelectorAll("dt")].map((d) => d.textContent);
    expect(facts).toEqual(["frame.address", "frame.since", "frame.delayLabel"]);
    expect(menu.querySelector("dd")?.textContent).toBe("10.0.0.5");
    const items = [...menu.querySelectorAll("button")];
    expect(items.map((b) => b.textContent)).toEqual([
      "frame.copyAddress",
      "frame.reconnect",
      "frame.disconnect",
    ]);
    for (const item of items)
      expect(item.firstElementChild?.tagName.toLowerCase()).toBe("svg");
    fireEvent.click(items[2]);
    expect(m.handles.t1.disconnect).toHaveBeenCalled();
  });

  it("turns yellow when slow and red when lost", async () => {
    terminal("t1", 900);
    m.activeId = "t1";
    const { unmount } = render(<BottomBar phone={false} />);
    await waitFor(() =>
      expect(screen.getByText(/nas/).closest("button")?.dataset.tone).toBe(
        "warn",
      ),
    );
    unmount();
    m.list = [];
    terminal("t2", undefined, false);
    m.activeId = "t2";
    render(<BottomBar phone={false} />);
    await screen.findByText(/frame\.disconnected/);
    expect(screen.getByText(/nas/).closest("button")?.dataset.tone).toBe(
      "error",
    );
  });

  it("says connecting, then connected as soon as the session reports it", async () => {
    const state = { connected: false, connecting: true };
    const listeners = new Set<() => void>();
    m.list.push({
      id: "t1",
      instanceId: "t1",
      type: "terminal",
      label: "t1",
      host,
    });
    m.handles.t1 = {
      isConnected: () => state.connected,
      isConnecting: () => state.connecting,
      subscribeConnection: (listener: () => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      connectedSince: async () => 1_000,
      delay: async () => undefined,
    };
    m.activeId = "t1";
    render(<BottomBar phone={false} />);
    const label = await screen.findByText(/frame\.connecting/);
    expect(label.closest("button")?.dataset.tone).toBeUndefined();
    expect(screen.queryByText(/frame\.disconnected/)).toBeNull();
    state.connected = true;
    state.connecting = false;
    act(() => listeners.forEach((listener) => listener()));
    await screen.findByText(/frame\.connected/, {}, { timeout: 1000 });
  });

  it("lists connections to jump to, close or disconnect", async () => {
    terminal("t1");
    terminal("t2");
    render(<BottomBar phone={false} />);
    const button = await screen.findByText(/frame\.connections/);
    expect(button.textContent).toContain('{"count":1}');
    fireEvent.click(button);
    fireEvent.click(await screen.findByText("t2"));
    expect(m.setActive).toHaveBeenCalledWith("t2");
    // Jumping to one closes the menu, closing one keeps it open.
    expect(screen.queryByText("frame.disconnectAll")).toBeNull();
    fireEvent.click(button);
    fireEvent.click(screen.getAllByRole("button", { name: "common.close" })[0]);
    expect(m.close).toHaveBeenCalledWith("t1");
    fireEvent(
      screen.getByText("t2").closest("[data-slot=bar-menu-row]")!,
      new MouseEvent("auxclick", { bubbles: true, button: 1 }),
    );
    expect(m.close).toHaveBeenCalledWith("t2");
    fireEvent.click(screen.getByText("frame.disconnectAll"));
    expect(m.handles.t1.disconnect).toHaveBeenCalled();
    expect(m.handles.t2.disconnect).toHaveBeenCalled();
  });

  it("lists sessions still running from before a reload, to open again", async () => {
    const saved = { ...host, id: "1" };
    m.hosts = [saved as never];
    m.background = [
      { id: "old", hostId: 1, tabType: "terminal", label: "nas" },
      { id: "gone", hostId: 1, tabType: "terminal", label: "nas 2" },
    ];
    const startedAt = new Date(2026, 0, 1, 15, 5).getTime();
    m.sessions = [
      {
        sessionId: "s-1",
        tabInstanceId: "old",
        hostId: 1,
        createdAt: startedAt,
      },
    ];
    render(<BottomBar phone={false} />);
    const button = await screen.findByText(/frame\.connections/);
    expect(button.textContent).toContain('{"count":1}');
    fireEvent.click(button);
    const row = await screen.findByText(/frame\.leftRunning/);
    expect(row.closest("[data-slot=bar-menu-row]")?.textContent).toContain(
      new Date(startedAt).toLocaleTimeString([], {
        hour: "numeric",
        minute: "2-digit",
      }),
    );
    fireEvent.click(row);
    expect(screen.queryByText(/frame\.leftRunning/)).toBeNull();
    expect(m.open).toHaveBeenCalledWith(
      saved,
      "terminal",
      expect.objectContaining({ instanceId: "old", restoredSessionId: "s-1" }),
    );
  });

  it("counts hosts and offline ones on the Hosts page", () => {
    m.hosts = [host, { id: 2, name: "web" }];
    m.offline = new Set([2]);
    m.list = [{ id: "hm", type: "hosts", label: "Hosts" }];
    m.activeId = "hm";
    render(<BottomBar phone={false} />);
    expect(screen.getByText(/frame\.hosts/).textContent).toContain(
      'frame.offline {"count":1}',
    );
  });

  it("tells admins an update is ready, and nobody else", async () => {
    m.version = { status: "requires_update" };
    const { unmount } = render(<BottomBar phone={false} />);
    await act(async () => {});
    expect(screen.queryByText("frame.updateReady")).toBeNull();
    unmount();
    m.isAdmin = true;
    render(<BottomBar phone={false} />);
    expect(await screen.findByText("frame.updateReady")).toBeTruthy();
  });

  it("shows only jobs on a phone", () => {
    terminal("t1");
    m.activeId = "t1";
    render(<BottomBar phone />);
    expect(screen.getByText("phone jobs")).toBeTruthy();
    expect(screen.queryByText(/nas/)).toBeNull();
  });
});
