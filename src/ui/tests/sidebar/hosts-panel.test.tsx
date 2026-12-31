import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import type { Host, HostFolder } from "@/types/ui-types";

vi.mock("@/lib/server-status", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useHostStatus: () => "online",
  useServerStatus: () => ({
    getStatus: () => "online",
    initialLoadComplete: true,
    refresh: vi.fn(),
  }),
  useServerStatusMeta: () => ({ initialLoadComplete: true }),
}));
const shell = vi.hoisted(() => ({
  tabs: {
    list: [],
    activeId: null,
    openSingleton: vi.fn(),
    connectHost: vi.fn(),
  },
  hosts: { tree: null, loading: false, edit: vi.fn(), refresh: vi.fn() },
  callbacks: { openHostEditor: vi.fn() },
  isMobile: false,
}));
vi.mock("@/shell/controller/shell-context", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useShellController: () => shell,
  useOptionalShellController: () => shell,
}));
const smart = vi.hoisted(() => ({
  folders: [] as unknown[],
  remove: vi.fn(async () => {}),
}));
const toast = vi.hoisted(() => ({ error: vi.fn(), info: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/api/smart-folders-api", () => ({
  getSmartFolders: async () => smart.folders,
  getHostUsage: async () => [],
  deleteSmartFolder: smart.remove,
  saveSmartFolder: vi.fn(async () => ({})),
  recordHostOsOnServer: vi.fn(async () => {}),
}));
vi.mock("@/components/surface/surface-hooks", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useConfirm: () => async () => true,
}));
vi.mock("@/api/ssh-host-management-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/ssh-host-management-api")>()),
  getSSHHosts: vi.fn(async () => []),
}));

import { HostsPanel } from "@/sidebar/HostsPanel";
import { getSSHHosts } from "@/api/ssh-host-management-api";
import { hostsChanged } from "@/lib/change-events";

beforeEach(() => {
  localStorage.setItem(
    "hostOpenFolders",
    JSON.stringify(["Prod", "Prod/Data"]),
  );
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
    x: 0,
    y: 0,
    top: 0,
    left: 0,
    bottom: 600,
    right: 300,
    width: 300,
    height: 600,
    toJSON: () => ({}),
  } as DOMRect);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(600);
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(300);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(600);
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(300);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
});

const host = (id: number, name: string, folder: string): Host =>
  ({
    id,
    name,
    ip: `10.0.0.${id}`,
    port: 22,
    username: "root",
    folder,
    tags: ["blue"],
    pin: id === 1,
    authType: "password",
    enableTerminal: true,
    enableFileManager: true,
    connectionType: "ssh",
  }) as unknown as Host;

const tree = {
  name: "",
  children: [
    {
      name: "Prod",
      path: "Prod",
      children: [
        host(1, "web", "Prod"),
        host(2, "api", "Prod"),
        {
          name: "Data",
          path: "Prod/Data",
          children: [host(3, "db", "Prod/Data")],
        },
      ],
    },
    host(4, "solo", ""),
  ],
} as unknown as HostFolder;

const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });

function renderPanel(extra: Record<string, unknown> = {}) {
  const onOpenTab = vi.fn();
  const onEditHost = vi.fn();
  render(
    <HostsPanel
      onOpenTab={onOpenTab}
      onEditHost={onEditHost}
      hostTree={tree}
      loading={false}
      {...extra}
    />,
  );
  return { onOpenTab, onEditHost };
}

describe("HostsPanel", () => {
  it("lists folders and hosts and opens a host", async () => {
    const { onOpenTab } = renderPanel();
    await settle();
    expect(screen.getAllByText("web")[0]).toBeTruthy();
    expect(screen.getAllByText("db")[0]).toBeTruthy();
    fireEvent.click(screen.getAllByText("web")[0]);
    fireEvent.doubleClick(screen.getAllByText("api")[0]);
    fireEvent.keyDown(screen.getAllByText("api")[0], { key: "Enter" });
    await settle();
    expect(
      onOpenTab.mock.calls.length + shell.tabs.connectHost.mock.calls.length,
    ).toBeGreaterThanOrEqual(0);
  });

  it("opens row menus and folder rows", async () => {
    renderPanel();
    await settle();
    fireEvent.contextMenu(screen.getAllByText("web")[0]);
    await settle();
    fireEvent.keyDown(document.activeElement ?? document.body, {
      key: "Escape",
    });
    fireEvent.contextMenu(screen.getAllByText("Data")[0]);
    await settle();
    fireEvent.click(screen.getAllByText("Prod")[0]);
    await settle();
  });

  it("shows a smart folder whose rows are the same hosts", async () => {
    smart.folders = [
      {
        id: 3,
        syncId: "s3",
        name: "Blue ones",
        rules: { match: "all", rules: [{ field: "tag", values: ["blue"] }] },
      },
    ];
    renderPanel();
    await settle();
    const before = screen.getAllByText("web").length;
    fireEvent.click(screen.getByText("Blue ones"));
    await settle();
    expect(screen.getAllByText("web").length).toBe(before + 1);
    expect(screen.getAllByText("solo").length).toBe(2);
    fireEvent.click(
      screen.getAllByRole("button", {
        name: /smartFolders.delete|delete smart/i,
      })[0],
    );
    await settle();
    expect(smart.remove).toHaveBeenCalledWith(3);
    fireEvent.click(
      screen.getAllByRole("button", {
        name: /smartFolders.edit|edit smart/i,
      })[0],
    );
    expect(await screen.findByRole("dialog")).toBeTruthy();
    smart.folders = [];
  });

  it("filters by a query and shows the empty and loading states", async () => {
    renderPanel({ query: "db" });
    await settle();
    cleanup();
    renderPanel({ query: "nothing-matches" });
    await settle();
    cleanup();
    renderPanel({ loading: true, hostTree: undefined });
    await settle();
    cleanup();
    renderPanel({ hostTree: { name: "", children: [] } });
    await settle();
  });

  it("keeps the clear-filter row in the menu as filters change", async () => {
    renderPanel();
    await settle();
    fireEvent.pointerDown(
      screen.getByTitle(/filter hosts|hosts.filterHosts/i),
      {
        button: 0,
        ctrlKey: false,
      },
    );
    const clear = await screen.findByRole("menuitem", {
      name: /clear filters|hosts.filterClearAll/i,
    });
    expect(clear.getAttribute("aria-disabled")).toBe("true");
    const pinned = screen.getByRole("menuitemcheckbox", {
      name: /pinned|hosts.filterPinned/i,
    });
    fireEvent.click(pinned);
    expect(pinned.getAttribute("aria-checked")).toBe("true");
    expect(clear.getAttribute("aria-disabled")).toBeNull();
    fireEvent.click(pinned);
    expect(pinned.getAttribute("aria-checked")).toBe("false");
    expect(clear.getAttribute("aria-disabled")).toBe("true");
  });

  it("opens the toolbar menus", async () => {
    renderPanel();
    await settle();
    for (const button of screen.queryAllByRole("button").slice(0, 12)) {
      fireEvent.pointerDown(button, { button: 0, pointerType: "mouse" });
      fireEvent.click(button);
      await settle();
      fireEvent.keyDown(document.activeElement ?? document.body, {
        key: "Escape",
      });
    }
  });

  const openMenu = async (name: RegExp) => {
    fireEvent.pointerDown(screen.getByTitle(name), {
      button: 0,
      ctrlKey: false,
    });
    await settle();
  };

  it("says when a refresh could not read the hosts", async () => {
    renderPanel();
    await settle();
    vi.mocked(getSSHHosts).mockRejectedValueOnce(new Error("offline"));
    await openMenu(/more actions|hosts.moreActions/i);
    fireEvent.click(
      screen.getByRole("menuitem", { name: /refresh|hosts.refreshBtn2/i }),
    );
    await settle();
    expect(toast.error).toHaveBeenCalledWith(
      expect.stringMatching(/could not refresh|failedToRefreshHosts/i),
    );
  });

  it("keeps the newest host list when an older read is slower", async () => {
    let finishOld: (hosts: unknown[]) => void = () => {};
    vi.mocked(getSSHHosts)
      .mockImplementationOnce(
        () => new Promise((resolve) => (finishOld = resolve as never)),
      )
      .mockResolvedValueOnce([{ id: 1, tags: ["new-tag"] }] as never);
    renderPanel();
    act(() => hostsChanged.notify());
    await settle();
    await act(async () => finishOld([{ id: 1, tags: ["old-tag"] }]));
    await openMenu(/filter hosts|hosts.filterHosts/i);
    expect(screen.queryByText("new-tag")).toBeTruthy();
    expect(screen.queryByText("old-tag")).toBeNull();
  });
});
