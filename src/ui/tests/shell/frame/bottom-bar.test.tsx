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
}));

vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) =>
      opts ? `${key} ${JSON.stringify(opts)}` : key,
  }),
}));
vi.mock("@/shell/controller/ShellControllerProvider", () => ({
  useShellController: () => ({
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
      targetTerminal: null,
    },
  }),
}));
vi.mock("@/lib/ServerStatusContext", () => ({
  useServerStatus: () => ({
    getStatus: (id: number) => (m.offline.has(id) ? "offline" : "online"),
  }),
}));
vi.mock("@/features/sync/sync/use-sync-status", () => ({
  useSyncTone: () => "ok",
}));
vi.mock("@/jobs/JobsButton", () => ({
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

  it("lists connections to jump to, close or disconnect", async () => {
    terminal("t1");
    terminal("t2");
    render(<BottomBar phone={false} />);
    const button = await screen.findByText(/frame\.connections/);
    expect(button.textContent).toContain('{"count":1}');
    fireEvent.click(button);
    fireEvent.click(await screen.findByText("t2"));
    expect(m.setActive).toHaveBeenCalledWith("t2");
    fireEvent.click(screen.getAllByRole("button", { name: "common.close" })[0]);
    expect(m.close).toHaveBeenCalledWith("t1");
    fireEvent.click(screen.getByText("frame.disconnectAll"));
    expect(m.handles.t1.disconnect).toHaveBeenCalled();
    expect(m.handles.t2.disconnect).toHaveBeenCalled();
  });

  it("counts hosts and offline ones on the Hosts page", () => {
    m.hosts = [host, { id: 2, name: "web" }];
    m.offline = new Set([2]);
    m.list = [{ id: "hm", type: "host-manager", label: "Hosts" }];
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
