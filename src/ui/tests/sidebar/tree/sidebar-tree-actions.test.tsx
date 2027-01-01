import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { Host, HostFolder } from "@/types/ui-types";
import { SidebarTree } from "@/sidebar/tree/SidebarTree";
import { withLiveStatus } from "@/sidebar/live-host-status";

type Props = Record<string, any>;

const rows = vi.hoisted(() => new Map<string, Record<string, any>>());
const drawn = vi.hoisted(() => [] as string[]);
const api = vi.hoisted(() => ({
  bulkUpdateSSHHosts: vi.fn(),
  deleteSSHHost: vi.fn(),
  renameFolder: vi.fn(),
  updateFolderMetadata: vi.fn(),
  deleteAllHostsInFolder: vi.fn(),
  reorderSSHHosts: vi.fn(),
  reorderFolders: vi.fn(),
  getHostPolicy: vi.fn(),
}));
const resetHostToDefaults = vi.hoisted(() => vi.fn());
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
const confirmAnswer = vi.hoisted(() => ({ value: true }));
const confirm = vi.hoisted(() => vi.fn());
const duplicateHost = vi.hoisted(() => vi.fn());
const translation = vi.hoisted(() => ({ t: (key: string) => key }));
const prefs = vi.hoisted(() => ({
  showResourceBars: false,
  showStatusStripes: false,
  rowActions: "hover",
  emptyStateVerbosity: "guided",
}));
const plugins = vi.hoisted(() => ({
  list: [
    {
      id: "p1",
      name: "P1",
      icon: "box",
      contributes: { settings: { host: { enableKey: "on" } } },
    },
    { id: "p2", name: "P2", contributes: {} },
  ],
}));
const slotInvoke = vi.hoisted(() => vi.fn());

vi.mock("@/api/ssh-host-management-api", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  bulkUpdateSSHHosts: api.bulkUpdateSSHHosts,
  deleteSSHHost: api.deleteSSHHost,
  reorderSSHHosts: api.reorderSSHHosts,
  getHostPolicy: api.getHostPolicy,
}));
vi.mock("@/api/credentials-api", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  renameFolder: api.renameFolder,
  updateFolderMetadata: api.updateFolderMetadata,
  deleteAllHostsInFolder: api.deleteAllHostsInFolder,
  reorderFolders: api.reorderFolders,
}));
// The dialog and the toast have their own test.
vi.mock("i18next", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  t: (key: string) => key,
}));
vi.mock("@/api/trash-api", () => ({ getTrash: async () => ({ days: 30 }) }));
vi.mock("@/api/host-defaults-api", () => ({ resetHostToDefaults }));
vi.mock("sonner", () => ({ toast }));
const tabsApi = vi.hoisted(() => ({ openSingletonTab: vi.fn() }));
vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useTranslation: () => translation,
  useTabs: () => tabsApi,
}));
vi.mock("@/components/surface/surface-hooks", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useConfirm: () => confirm,
}));
vi.mock("@/hosts/duplicate-host", () => ({ duplicateHost }));
const shareRequest = vi.hoisted(() => ({ current: null as unknown }));
vi.mock("@/hosts/page-requests", () => ({
  requestShare: (request: unknown) => {
    shareRequest.current = request;
  },
}));
vi.mock("@/registry/host-connection-tabs", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  resolveHostTabType: (host: Host) =>
    host.name === "no-tab" ? null : "terminal",
}));
vi.mock("@/settings/use-plugin-host-sections", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  usePluginHostSections: () => plugins.list,
}));
vi.mock("@/contexts/ui-preferences", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useAreaPreferences: () => prefs,
}));
vi.mock("@/components/dropdown-menu", () => ({
  DropdownMenu: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
  DropdownMenuTrigger: ({ children }: { children: React.ReactNode }) => (
    <>{children}</>
  ),
  DropdownMenuContent: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
  DropdownMenuItem: (props: {
    children: React.ReactNode;
    onClick: () => void;
  }) => (
    <button data-menu-item onClick={props.onClick}>
      {props.children}
    </button>
  ),
}));
vi.mock("@/shell/ActionSlot", () => ({
  ActionSlot: (props: {
    context: () => unknown[];
    renderItem: (
      contribution: { titleKey: string },
      invoke: () => void,
    ) => React.ReactNode;
  }) =>
    props.renderItem({ titleKey: "slot.export" }, () =>
      slotInvoke(...props.context()),
    ),
}));
vi.mock("@/sidebar/FolderMetadataDialog", () => ({
  FolderMetadataDialog: (props: {
    mode: string;
    initial?: { name: string };
    currentPath?: string;
    onSubmit: (value: Record<string, unknown>) => Promise<void>;
    onOpenChange: (open: boolean) => void;
  }) => (
    <div data-testid="folder-dialog">
      {props.mode}:{props.initial?.name ?? ""}:{props.currentPath ?? ""}
      <button
        onClick={() =>
          void props.onSubmit({
            name: (window as unknown as { folderName: string }).folderName,
            color: "red",
            icon: "box",
            credentialId: null,
            localOnly: false,
          })
        }
      >
        save-folder
      </button>
      <button onClick={() => props.onOpenChange(true)}>keep-folder</button>
      <button onClick={() => props.onOpenChange(false)}>close-folder</button>
    </div>
  ),
}));
vi.mock("@/hosts/HostShareModal", () => ({
  HostShareModal: (props: { folder: string; onClose: () => void }) => (
    <div data-testid="share-modal">
      {props.folder}
      <button onClick={props.onClose}>close-share</button>
    </div>
  ),
}));
vi.mock("@/sidebar/tree/FolderItem/FolderItem", () => ({
  FolderItem: (props: Props) => {
    rows.set(`folder:${props.folder.path ?? props.folder.name}`, props);
    return (
      <div role="treeitem" tabIndex={-1} data-row="folder">
        {props.folder.name}
      </div>
    );
  },
}));
vi.mock(
  "@/sidebar/tree/FolderItem/folder-host-count",
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    folderHostCount: () => 2,
  }),
);
vi.mock("@/sidebar/tree/HostItem/HostItem", () => ({
  HostItem: (props: Props) => {
    rows.set(`host:${props.host.id}`, props);
    drawn.push(props.host.id);
    return (
      <button
        role="treeitem"
        data-row="host"
        onClick={() => props.onOpenTab("terminal")}
      >
        {props.host.name}
      </button>
    );
  },
}));

function host(id: string, extra: Partial<Host> = {}): Host {
  return {
    id,
    name: `h${id}`,
    ip: `10.0.0.${id}`,
    username: "root",
    folder: "",
    tags: [],
    ...extra,
  } as unknown as Host;
}

function folder(
  path: string,
  children: (Host | HostFolder)[],
  extra: Partial<HostFolder> = {},
): HostFolder {
  return {
    name: path.split(" / ").at(-1)!,
    path,
    children,
    ...extra,
  } as unknown as HostFolder;
}

function tree(): (Host | HostFolder)[] {
  return [
    folder("Prod", [
      host("1", { folder: "Prod", sortOrder: 1 }),
      host("2", { folder: "Prod", sortOrder: 2 }),
    ]),
    folder("Lab", [
      folder("Lab / Inner", [host("5", { folder: "Lab / Inner" })]),
    ]),
    host("3", {
      sortOrder: 1,
      childHosts: [host("4", { parentHostId: "3" })],
    }),
    host("6", { isShared: true, permissionLevel: "connect", sortOrder: 2 }),
    host("7", { name: "no-tab", sortOrder: 3 }),
  ];
}

const row = (key: string) => {
  const props = rows.get(key);
  if (!props) throw new Error(`no row ${key}`);
  return props;
};

async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

function renderTree(props: Partial<Parameters<typeof SidebarTree>[0]> = {}) {
  const onOpenTab = vi.fn();
  const onEditHost = vi.fn();
  const onShareHost = vi.fn();
  const onToggleSelectionMode = vi.fn();
  const view = render(
    <SidebarTree
      onOpenTab={onOpenTab}
      onEditHost={onEditHost}
      onShareHost={onShareHost}
      selectionMode={false}
      onToggleSelectionMode={onToggleSelectionMode}
      {...props}
    >
      {props.children ?? tree()}
    </SidebarTree>,
  );
  return {
    ...view,
    onOpenTab,
    onEditHost,
    onShareHost,
    onToggleSelectionMode,
  };
}

const changed = vi.fn();

// Loads with the first delete, which on a busy machine takes longer than flush().
beforeAll(async () => {
  await import("@/trash/delete-flow");
});

beforeEach(() => {
  rows.clear();
  localStorage.setItem(
    "hostOpenFolders",
    JSON.stringify(["Prod", "Lab", "Lab / Inner"]),
  );
  confirmAnswer.value = true;
  confirm.mockImplementation(async () => confirmAnswer.value);
  for (const fn of Object.values(api)) fn.mockResolvedValue({});
  api.getHostPolicy.mockResolvedValue({ manualCreate: true });
  resetHostToDefaults.mockResolvedValue({});
  window.addEventListener("termix:hosts-changed", changed);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    () =>
      ({
        x: 0,
        y: 0,
        width: 300,
        height: 40,
        top: 0,
        left: 0,
        right: 300,
        bottom: 40,
        toJSON() {},
      }) as DOMRect,
  );
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(2000);
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(300);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(2000);
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(300);
});

afterEach(() => {
  cleanup();
  window.removeEventListener("termix:hosts-changed", changed);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  localStorage.clear();
});

describe("SidebarTree states", () => {
  it("shows a skeleton while loading", () => {
    renderTree({ loading: true });
    expect(
      screen.getByRole("status", { name: "hosts.loadingHosts" }),
    ).toBeTruthy();
  });

  it("offers to add the first host and says when a search finds nothing", async () => {
    const added = vi.fn();
    window.addEventListener("host-manager:add-host", added);
    const view = renderTree({ children: [] });
    expect(screen.getByText("hosts.noHostsYet")).toBeTruthy();
    fireEvent.click(screen.getByText("hosts.addHost"));
    expect(added).toHaveBeenCalled();
    window.removeEventListener("host-manager:add-host", added);
    view.rerender(
      <SidebarTree
        onOpenTab={vi.fn()}
        onEditHost={vi.fn()}
        selectionMode={false}
        onToggleSelectionMode={vi.fn()}
        query="zzz"
      >
        {tree()}
      </SidebarTree>,
    );
    expect(screen.getByText("hosts.noHostsMatchSearch")).toBeTruthy();
    expect(screen.queryByText("hosts.addHost")).toBeNull();
  });

  it("renders every row shape the tray settings allow", () => {
    prefs.showResourceBars = true;
    const tagged = [
      host("1", { tags: ["web"], status: "online" } as Partial<Host>),
      host("2"),
    ];
    for (const trayTrigger of [
      "always",
      "actionsOnly",
      "click",
      "hover",
    ] as const) {
      const view = renderTree({
        children: tagged,
        trayTrigger,
        rowFields: { showAddress: false } as never,
      });
      act(() => row("host:1").onHoverChange(true));
      act(() => row("host:1").onTrayOpenChange(true));
      act(() => row("host:1").onMenuOpenChange(true));
      expect(row("host:1").isTrayOpen).toBe(true);
      expect(row("host:1").isMenuOpen).toBe(true);
      act(() => row("host:2").onHoverChange(false));
      expect(row("host:1").isHovered).toBe(true);
      act(() => row("host:1").onHoverChange(false));
      act(() => row("host:1").onTrayOpenChange(false));
      act(() => row("host:1").onMenuOpenChange(false));
      expect(row("host:1").isHovered).toBe(false);
      view.unmount();
    }
    renderTree({ children: tagged, density: "compact", striped: false });
    expect(row("host:2").stripeIndex).toBe(0);
    prefs.showResourceBars = false;
  });

  it("redraws one row when one host changes status", async () => {
    const source = { name: "", children: tree() };
    const statusWith = (down: number) =>
      withLiveStatus(source, (id) => (id === down ? "offline" : "online"))
        .children;
    const view = renderTree({ children: statusWith(0) });
    await flush();
    drawn.length = 0;
    view.rerender(
      <SidebarTree
        onOpenTab={vi.fn()}
        onEditHost={vi.fn()}
        onShareHost={vi.fn()}
        selectionMode={false}
        onToggleSelectionMode={vi.fn()}
      >
        {statusWith(2)}
      </SidebarTree>,
    );
    await flush();
    expect(drawn).toEqual(["2"]);
  });

  it("blurs the clicked row before opening a tab", async () => {
    const { onOpenTab, onEditHost, onShareHost } = renderTree();
    const button = screen.getByText("h1");
    button.focus();
    expect(document.activeElement).toBe(button);
    fireEvent.click(button);
    expect(document.activeElement).not.toBe(button);
    expect(onOpenTab).toHaveBeenCalledWith(
      expect.objectContaining({ id: "1" }),
      "terminal",
      undefined,
    );
    act(() => row("host:1").onEditHost());
    expect(onEditHost).toHaveBeenCalledWith(
      expect.objectContaining({ id: "1" }),
    );
    act(() => row("host:1").onShareHost());
    expect(onShareHost).toHaveBeenCalled();
    act(() => row("host:1").onDuplicate());
    await vi.waitFor(() => expect(duplicateHost).toHaveBeenCalled());
  });

  it("finds and opens hosts with the speed search", () => {
    const { onOpenTab } = renderTree({ hostClickBehavior: "newTab" });
    const list = screen.getByLabelText("hosts.speedSearchList");
    fireEvent.keyDown(list, { key: "h" });
    const input = screen.getByLabelText(
      "hosts.speedSearch",
    ) as HTMLInputElement;
    expect(document.activeElement).toBe(input);
    const status = () => screen.getAllByRole("status")[0].textContent;
    expect(status()).toBe("1 / 6");
    fireEvent.change(input, { target: { value: "h2" } });
    expect(status()).toBe("1 / 1");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onOpenTab).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: "2" }),
      "terminal",
      { forceNewTab: true },
    );
    expect(screen.queryByLabelText("hosts.speedSearch")).toBeNull();
    fireEvent.keyDown(list, { key: "/" });
    const nextSearch = screen.getByLabelText("hosts.speedSearch");
    fireEvent.change(nextSearch, { target: { value: "no-tab" } });
    fireEvent.keyDown(nextSearch, { key: "Enter" });
    // No way to connect, so its overview opens.
    expect(onOpenTab).toHaveBeenLastCalledWith(
      expect.objectContaining({ name: "no-tab" }),
      "host-overview",
      { forceNewTab: true },
    );
    fireEvent.keyDown(list, { key: "/" });
    const lastSearch = screen.getByLabelText("hosts.speedSearch");
    fireEvent.change(lastSearch, { target: { value: "no-tab" } });
    fireEvent.keyDown(lastSearch, { key: "Escape" });
    expect(screen.queryByLabelText("hosts.speedSearch")).toBeNull();
    // The focus goes to the match.
    expect(document.activeElement?.getAttribute("role")).toBe("treeitem");

    fireEvent.keyDown(list, { key: "h" });
    fireEvent.blur(screen.getByLabelText("hosts.speedSearch"), {
      relatedTarget: document.body,
    });
    expect(screen.queryByLabelText("hosts.speedSearch")).toBeNull();
  });

  it("keeps typed keys for selection and arranging", () => {
    renderTree({ selectionMode: true });
    fireEvent.keyDown(screen.getByLabelText("hosts.speedSearchList"), {
      key: "h",
    });
    expect(screen.queryByLabelText("hosts.speedSearch")).toBeNull();
  });

  it("leaves out the share action without a handler", () => {
    renderTree({ onShareHost: undefined });
    expect(row("host:1").onShareHost).toBeUndefined();
  });
});

describe("SidebarTree folders and parents", () => {
  it("opens, closes and reveals folders and parent hosts", () => {
    renderTree();
    act(() => row("folder:Prod").onToggleFolder("Prod"));
    expect(JSON.parse(localStorage.getItem("hostOpenFolders")!)).not.toContain(
      "Prod",
    );
    act(() => row("folder:Prod").onToggleFolder("Prod"));
    expect(JSON.parse(localStorage.getItem("hostOpenFolders")!)).toContain(
      "Prod",
    );
    act(() => row("host:3").onToggleExpand());
    expect(JSON.parse(localStorage.getItem("hostClosedParents")!)).toEqual([
      "host:3",
    ]);
    expect(row("host:3").isExpanded).toBe(false);
    act(() => row("host:3").onToggleExpand());
    expect(JSON.parse(localStorage.getItem("hostClosedParents")!)).toEqual([]);
    expect(row("host:1").onToggleExpand).toBeUndefined();

    act(() => {
      window.dispatchEvent(new Event("hosts:collapse-all"));
    });
    expect(JSON.parse(localStorage.getItem("hostOpenFolders")!)).toEqual([]);
    expect(JSON.parse(localStorage.getItem("hostClosedParents")!)).toEqual([
      "host:3",
    ]);
    act(() => {
      window.dispatchEvent(new CustomEvent("hosts:reveal", { detail: 5 }));
      window.dispatchEvent(new CustomEvent("hosts:reveal", { detail: "99" }));
      window.dispatchEvent(new CustomEvent("hosts:reveal", { detail: "5" }));
    });
    expect(JSON.parse(localStorage.getItem("hostOpenFolders")!)).toEqual([
      "Lab",
      "Lab / Inner",
    ]);
    act(() => {
      window.dispatchEvent(new CustomEvent("hosts:reveal", { detail: "5" }));
      window.dispatchEvent(new CustomEvent("hosts:reveal", { detail: "4" }));
    });
    expect(JSON.parse(localStorage.getItem("hostClosedParents")!)).toEqual([]);
    act(() => {
      window.dispatchEvent(new CustomEvent("hosts:reveal", { detail: "4" }));
      window.dispatchEvent(new Event("hosts:expand-all"));
    });
    expect(JSON.parse(localStorage.getItem("hostOpenFolders")!)).toEqual([
      "Lab",
      "Lab / Inner",
      "Prod",
    ]);
  });

  it("ignores broken saved open state", () => {
    localStorage.setItem("hostOpenFolders", "{");
    localStorage.setItem("hostClosedParents", "{");
    renderTree();
    expect(rows.has("host:1")).toBe(false);
    expect(row("host:4").depth).toBe(1);
  });

  it("restores the folders open in the old layout", () => {
    localStorage.setItem("hostOpenFolders", "[]");
    localStorage.setItem(
      "termix_pendingCollapsedFolders",
      JSON.stringify(["Lab"]),
    );
    renderTree();
    expect(JSON.parse(localStorage.getItem("hostOpenFolders")!)).toEqual([
      "Lab / Inner",
      "Prod",
    ]);
    expect(rows.has("host:1")).toBe(true);
  });

  it("creates and edits folders", async () => {
    const win = window as unknown as { folderName: string };
    renderTree();
    act(() => {
      window.dispatchEvent(
        new CustomEvent("hosts:create-folder", { detail: "Lab" }),
      );
    });
    expect((await screen.findByTestId("folder-dialog")).textContent).toContain(
      "create::",
    );
    win.folderName = "New";
    await act(async () => fireEvent.click(screen.getByText("save-folder")));
    expect(api.updateFolderMetadata).toHaveBeenLastCalledWith(
      "Lab / New",
      "red",
      "box",
      null,
      false,
    );
    expect(toast.success).toHaveBeenCalledWith("hosts.folderSaved");
    fireEvent.click(screen.getByText("keep-folder"));
    expect(screen.queryByTestId("folder-dialog")).toBeTruthy();
    fireEvent.click(screen.getByText("close-folder"));
    expect(screen.queryByTestId("folder-dialog")).toBeNull();

    act(() => {
      window.dispatchEvent(new CustomEvent("hosts:create-folder"));
    });
    await screen.findByTestId("folder-dialog");
    await act(async () => fireEvent.click(screen.getByText("save-folder")));
    expect(api.updateFolderMetadata).toHaveBeenLastCalledWith(
      "New",
      "red",
      "box",
      null,
      false,
    );
    fireEvent.click(screen.getByText("close-folder"));

    const inner = row("folder:Lab / Inner").folder;
    act(() => row("folder:Lab / Inner").onManageFolder(inner));
    expect(screen.getByTestId("folder-dialog").textContent).toContain(
      "edit:Inner:Lab / Inner",
    );
    win.folderName = "Renamed";
    await act(async () => fireEvent.click(screen.getByText("save-folder")));
    expect(api.renameFolder).toHaveBeenCalledWith(
      "Lab / Inner",
      "Lab / Renamed",
    );
    expect(api.updateFolderMetadata).toHaveBeenLastCalledWith(
      "Lab / Renamed",
      "red",
      "box",
      null,
      false,
    );
    fireEvent.click(screen.getByText("close-folder"));

    api.renameFolder.mockClear();
    act(() => row("folder:Prod").onManageFolder(row("folder:Prod").folder));
    win.folderName = "Prod";
    await act(async () => fireEvent.click(screen.getByText("save-folder")));
    expect(api.renameFolder).not.toHaveBeenCalled();
    act(() =>
      row("folder:Prod").onManageFolder({
        name: "Bare",
        children: [],
      }),
    );
    win.folderName = "Bare2";
    await act(async () => fireEvent.click(screen.getByText("save-folder")));
    expect(api.renameFolder).toHaveBeenCalledWith("Bare", "Bare2");

    api.updateFolderMetadata.mockRejectedValueOnce(new Error("no"));
    await act(async () => fireEvent.click(screen.getByText("save-folder")));
    expect(toast.error).toHaveBeenCalledWith("hosts.failedToSaveFolder");
  });

  it("shows a rename that was saved when the folder's looks were not", async () => {
    renderTree();
    api.updateFolderMetadata.mockRejectedValueOnce(new Error("no"));
    (window as unknown as { folderName: string }).folderName = "Renamed";
    act(() => row("folder:Prod").onManageFolder(row("folder:Prod").folder));
    await screen.findByTestId("folder-dialog");
    await act(async () => fireEvent.click(screen.getByText("save-folder")));
    expect(api.renameFolder).toHaveBeenCalledWith("Prod", "Renamed");
    expect(toast.error).toHaveBeenCalledWith("hosts.failedToSaveFolder");
    expect(changed).toHaveBeenCalled();
  });

  it("deletes a folder after asking", async () => {
    renderTree();
    const prod = row("folder:Prod").folder;
    await act(async () => row("folder:Prod").onDeleteFolder(prod));
    await vi.waitFor(() => expect(toast.success).toHaveBeenCalled());
    expect(api.deleteAllHostsInFolder).toHaveBeenCalledWith("Prod", {
      forGood: false,
    });
    expect(toast.success).toHaveBeenCalledWith(
      "hosts.folderDeleted",
      undefined,
    );

    api.deleteAllHostsInFolder.mockRejectedValueOnce(new Error("no"));
    await act(async () =>
      row("folder:Prod").onDeleteFolder({ name: "Odd", children: [] }),
    );
    await vi.waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(api.deleteAllHostsInFolder).toHaveBeenLastCalledWith("Odd", {
      forGood: false,
    });
    expect(toast.error).toHaveBeenCalledWith("hosts.failedToDeleteFolder");

    confirmAnswer.value = false;
    api.deleteAllHostsInFolder.mockClear();
    await act(async () => row("folder:Prod").onDeleteFolder(prod));
    await flush();
    expect(api.deleteAllHostsInFolder).not.toHaveBeenCalled();
  });

  it("deletes a host after asking", async () => {
    renderTree();
    await act(async () => row("host:1").onDelete());
    await flush();
    expect(api.deleteSSHHost).toHaveBeenCalledWith(1, { forGood: false });
    expect(toast.success).toHaveBeenCalledWith("hosts.deletedHost", undefined);
    api.deleteSSHHost.mockRejectedValueOnce(new Error("no"));
    await act(async () => row("host:2").onDelete());
    await flush();
    expect(toast.error).toHaveBeenCalledWith("hosts.failedToDeleteCount");
  });

  it("opens every session in a folder and shares a folder", async () => {
    const { onOpenTab } = renderTree();
    act(() =>
      row("folder:Prod").onOpenAllSessions(
        folder("Mixed", [host("1"), host("7", { name: "no-tab" })]),
      ),
    );
    expect(onOpenTab).toHaveBeenCalledTimes(1);
    act(() => row("folder:Prod").onShareFolder(row("folder:Prod").folder));
    expect(shareRequest.current).toEqual({ folder: "Prod" });
    expect(tabsApi.openSingletonTab).toHaveBeenCalledWith("hosts");
    act(() => row("folder:Prod").onShareFolder({ name: "Raw", children: [] }));
    expect(shareRequest.current).toEqual({ folder: "Raw" });
  });
});

describe("SidebarTree moves", () => {
  it("moves hosts into a folder and keeps an emptied folder", async () => {
    renderTree();
    await act(async () =>
      row("folder:Lab").onMoveHostsToFolder(["1", "2", "6", "x"], "Lab"),
    );
    expect(api.bulkUpdateSSHHosts).toHaveBeenCalledWith([1, 2, NaN], {
      folder: "Lab",
      parentHostId: null,
    });
    expect(api.updateFolderMetadata).toHaveBeenCalledWith("Prod");
    expect(changed).toHaveBeenCalled();
    expect(toast.success).toHaveBeenCalledWith("hosts.movedToFolder");

    api.updateFolderMetadata.mockRejectedValueOnce(new Error("no"));
    await act(async () => row("folder:Lab").onMoveHostsToFolder(["1"], ""));
    expect(toast.success).toHaveBeenCalledTimes(2);

    api.bulkUpdateSSHHosts.mockClear();
    await act(async () => row("folder:Lab").onMoveHostsToFolder(["6"], "Lab"));
    expect(api.bulkUpdateSSHHosts).not.toHaveBeenCalled();

    api.bulkUpdateSSHHosts.mockRejectedValueOnce(new Error("no"));
    await act(async () => row("folder:Lab").onMoveHostsToFolder(["5"], "Prod"));
    expect(toast.error).toHaveBeenCalledWith("hosts.failedToMoveHosts");
  });

  it("says a move failed when the server refused some of the hosts", async () => {
    renderTree();
    api.bulkUpdateSSHHosts.mockResolvedValueOnce({ updated: 1, failed: 1 });
    await act(async () =>
      row("folder:Lab").onMoveHostsToFolder(["1", "2"], "Lab"),
    );
    expect(toast.error).toHaveBeenCalledWith("hosts.failedToMoveHosts");
    expect(toast.success).not.toHaveBeenCalled();
    // The hosts that did move have to show.
    expect(changed).toHaveBeenCalled();
  });

  it("nests hosts under a parent host", async () => {
    renderTree();
    await act(async () => row("host:3").onDropChildHosts(["1"]));
    expect(api.bulkUpdateSSHHosts).toHaveBeenCalledWith([1], {
      parentHostId: 3,
    });
    expect(toast.success).toHaveBeenCalledWith("hosts.movedToParent");

    api.bulkUpdateSSHHosts.mockClear();
    await act(async () => row("host:3").onDropChildHosts(["6"]));
    await act(async () => row("host:3").onDropChildHosts(["3"]));
    expect(api.bulkUpdateSSHHosts).not.toHaveBeenCalled();
    await act(async () => row("host:4").onDropChildHosts(["3"]));
    expect(toast.error).toHaveBeenCalledWith("hosts.cannotNestUnderDescendant");
    expect(api.bulkUpdateSSHHosts).not.toHaveBeenCalled();

    api.bulkUpdateSSHHosts.mockRejectedValueOnce(new Error("no"));
    await act(async () => row("host:3").onDropChildHosts(["2"]));
    expect(toast.error).toHaveBeenCalledWith("hosts.failedToMoveHosts");
  });

  it("stops the parent walk on a loop", async () => {
    const loop = [
      host("1", { parentHostId: "2" }),
      host("2", { parentHostId: "1" }),
      host("3"),
    ];
    renderTree({ children: loop });
    await act(async () => row("host:1").onDropChildHosts(["3"]));
    expect(api.bulkUpdateSSHHosts).toHaveBeenCalledWith([3], {
      parentHostId: 1,
    });
  });

  it("drops dragged hosts on the empty list area", async () => {
    renderTree({ arrangeLocked: false });
    act(() => row("host:1").onDragStart());
    const list = screen.getByLabelText("hosts.speedSearchList");
    fireEvent.dragOver(list);
    expect(list.className).toContain("ring");
    fireEvent.dragLeave(list);
    fireEvent.dragOver(list);
    fireEvent.dragEnd(list);
    fireEvent.dragOver(screen.getByText("h2"));
    await act(async () => {
      fireEvent.drop(list);
    });
    expect(api.bulkUpdateSSHHosts).toHaveBeenCalledWith([1], {
      folder: "",
      parentHostId: null,
    });
    fireEvent.drop(list);
    expect(api.bulkUpdateSSHHosts).toHaveBeenCalledTimes(1);
  });

  it("moves a folder into another folder", async () => {
    renderTree({ arrangeLocked: false });
    expect(row("folder:Lab").onMoveFolderInto).toBeUndefined();
    act(() => row("folder:Prod").onFolderDragStart("Prod"));
    expect(row("folder:Prod").isDragging).toBe(true);
    await act(async () => row("folder:Lab").onMoveFolderInto("Lab"));
    expect(api.renameFolder).toHaveBeenCalledWith("Prod", "Lab / Prod");

    act(() => row("folder:Lab").onFolderDragStart("Lab"));
    await act(async () => row("folder:Lab").onMoveFolderInto("Lab"));
    act(() => row("folder:Lab").onFolderDragStart("Lab"));
    await act(async () => row("folder:Lab").onMoveFolderInto("Lab / Inner"));
    act(() => row("folder:Lab / Inner").onFolderDragStart("Lab / Inner"));
    await act(async () => row("folder:Lab").onMoveFolderInto("Lab"));
    expect(api.renameFolder).toHaveBeenCalledTimes(1);

    api.renameFolder.mockRejectedValueOnce(new Error("no"));
    act(() => row("folder:Lab / Inner").onFolderDragStart("Lab / Inner"));
    await act(async () => row("folder:Prod").onMoveFolderInto("Prod"));
    expect(toast.error).toHaveBeenCalledWith("hosts.failedToSaveFolder");

    act(() => row("folder:Prod").onFolderDragStart("Prod"));
    act(() => row("folder:Prod").onFolderDragEnd());
    expect(row("folder:Lab").onMoveFolderInto).toBeUndefined();
  });

  it("drags a selection as one group", () => {
    renderTree({ selectionMode: true });
    act(() => row("host:1").onToggleSelect());
    act(() => row("host:2").onToggleSelect());
    act(() => row("host:1").onDragStart());
    expect(row("folder:Lab").draggedHostIds).toEqual(["1", "2"]);
    act(() => row("host:1").onDragEnd());
    expect(row("folder:Lab").draggedHostIds).toBeNull();
    act(() => row("host:3").onDragStart());
    expect(row("folder:Lab").draggedHostIds).toEqual(["3"]);
    act(() => row("host:3").onDragEnd());
    expect(row("folder:Lab").draggedHostIds).toBeNull();
  });
});

describe("SidebarTree reorder", () => {
  it("draws one drop line while arranging", () => {
    const { container } = renderTree({ arrangeLocked: false });
    act(() => row("host:3").onReorderHoverChange("before"));
    expect(row("host:3").isReorderHovered).toBe(true);
    expect(container.querySelector("[aria-hidden].absolute")).toBeTruthy();
    act(() => row("host:3").onReorderHoverChange("after"));
    act(() => row("folder:Prod").onReorderHoverChange("before"));
    expect(row("folder:Prod").reorderEdge).toBe("before");
    act(() => row("folder:Prod").onReorderHoverChange(null));
    expect(row("folder:Prod").reorderEdge).toBeNull();
  });

  it("puts a host dropped on a folder header at the end of it", async () => {
    renderTree({ arrangeLocked: false });
    act(() => row("host:3").onDragStart());
    await act(async () =>
      row("folder:Prod").onReorderDrop("folder:Prod", "after"),
    );
    expect(api.bulkUpdateSSHHosts).toHaveBeenCalledWith([3], {
      folder: "Prod",
      parentHostId: null,
    });
    expect(api.reorderSSHHosts).toHaveBeenCalledWith([
      { id: 1, sortOrder: expect.any(Number) },
      { id: 2, sortOrder: expect.any(Number) },
      { id: 3, sortOrder: expect.any(Number) },
    ]);

    act(() => row("host:3").onDragStart());
    api.bulkUpdateSSHHosts.mockClear();
    await act(async () =>
      row("folder:Prod").onReorderDrop("folder:__group__:tag", "after"),
    );
    expect(api.bulkUpdateSSHHosts).not.toHaveBeenCalled();

    act(() => row("host:6").onDragStart());
    await act(async () =>
      row("folder:Prod").onReorderDrop("folder:Prod", "after"),
    );
    expect(toast.error).toHaveBeenCalledWith("hosts.failedToMoveHosts");

    api.reorderSSHHosts.mockRejectedValueOnce(new Error("no"));
    act(() => row("host:3").onDragStart());
    await act(async () =>
      row("folder:Prod").onReorderDrop("folder:Lab", "after"),
    );
    expect(toast.error).toHaveBeenCalledTimes(2);
  });

  it("reorders hosts and moves them across parents", async () => {
    renderTree({ arrangeLocked: false });
    await act(async () => row("host:2").onReorderDrop("before"));
    expect(api.reorderSSHHosts).not.toHaveBeenCalled();

    act(() => row("host:2").onDragStart());
    expect(row("host:2").isDragging).toBe(true);
    await act(async () => row("host:1").onReorderDrop("before"));
    expect(api.reorderSSHHosts).toHaveBeenCalledTimes(1);
    expect(api.bulkUpdateSSHHosts).not.toHaveBeenCalled();

    act(() => row("host:1").onDragStart());
    await act(async () => row("host:3").onReorderDrop("before"));
    expect(api.bulkUpdateSSHHosts).toHaveBeenLastCalledWith([1], {
      folder: "",
      parentHostId: null,
    });

    act(() => row("host:1").onDragStart());
    await act(async () => row("host:5").onReorderDrop("after"));
    expect(api.bulkUpdateSSHHosts).toHaveBeenLastCalledWith([1], {
      folder: "Lab / Inner",
      parentHostId: null,
    });

    act(() => row("host:1").onDragStart());
    await act(async () => row("host:4").onReorderDrop("after"));
    expect(api.bulkUpdateSSHHosts).toHaveBeenLastCalledWith([1], {
      folder: "",
      parentHostId: 3,
    });

    api.bulkUpdateSSHHosts.mockClear();
    act(() => row("host:6").onDragStart());
    await act(async () => row("host:1").onReorderDrop("after"));
    expect(api.bulkUpdateSSHHosts).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith("hosts.failedToMoveHosts");

    act(() => row("host:1").onDragStart());
    await act(async () => row("host:1").onReorderDrop("after"));
    expect(api.bulkUpdateSSHHosts).not.toHaveBeenCalled();

    api.reorderSSHHosts.mockRejectedValueOnce(new Error("no"));
    act(() => row("host:2").onDragStart());
    await act(async () => row("host:1").onReorderDrop("before"));
    expect(toast.error).toHaveBeenCalledWith("hosts.failedToReorder");
  });

  it("reorders folders and ignores mixed drops", async () => {
    renderTree({ arrangeLocked: false });
    act(() => row("folder:Lab").onFolderDragStart("Lab"));
    await act(async () =>
      row("folder:Prod").onReorderDrop("folder:Prod", "before"),
    );
    expect(api.reorderFolders).toHaveBeenCalled();

    act(() => row("folder:Lab").onFolderDragStart("Lab"));
    await act(async () => row("host:1").onReorderDrop("before"));
    expect(api.reorderFolders).toHaveBeenCalledTimes(1);
    expect(api.reorderSSHHosts).not.toHaveBeenCalled();
  });
});

describe("SidebarTree selection bar", () => {
  it("selects, updates and connects the chosen hosts", async () => {
    const view = renderTree({ selectionMode: true });
    expect(
      (
        screen
          .getByText("hosts.connectSelected")
          .closest("button") as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    fireEvent.click(screen.getByText("hosts.selectAll"));
    expect(row("host:1").selected).toBe(true);
    fireEvent.click(screen.getByText("hosts.deselectAll"));
    expect(row("host:1").selected).toBe(false);
    act(() =>
      row("folder:Prod").onToggleSelectFolder(row("folder:Prod").folder),
    );
    expect(row("host:2").selected).toBe(true);

    const items = () =>
      Array.from(document.querySelectorAll("[data-menu-item]")).map(
        (item) => item as HTMLButtonElement,
      );
    expect(items().map((item) => item.textContent)).toEqual([
      "hosts.enablePluginFeature",
      "hosts.disablePluginFeature",
      "hostDefaults.resetAll",
      "hostDefaults.resetCore",
      "p1:plugin.name",
      "p2:plugin.name",
      "hosts.noFolderOption",
      "Lab",
      "Lab / Inner",
      "Prod",
    ]);
    await act(async () => fireEvent.click(items()[0]));
    expect(api.bulkUpdateSSHHosts).toHaveBeenCalledWith([1, 2], {
      pluginEnable: { p1: true },
    });
    expect(toast.success).toHaveBeenCalledWith("hosts.updatedCount");
    api.bulkUpdateSSHHosts.mockRejectedValueOnce(new Error("no"));
    await act(async () => fireEvent.click(items()[1]));
    expect(toast.error).toHaveBeenCalledWith("hosts.bulkUpdateFailed");

    await act(async () => fireEvent.click(items()[2]));
    expect(resetHostToDefaults).toHaveBeenLastCalledWith([1, 2], { all: true });
    await act(async () => fireEvent.click(items()[4]));
    expect(resetHostToDefaults).toHaveBeenLastCalledWith([1, 2], {
      namespaces: ["p1"],
    });
    expect(toast.success).toHaveBeenCalledWith("hostDefaults.resetDone");
    resetHostToDefaults.mockRejectedValueOnce(new Error("no"));
    await act(async () => fireEvent.click(items()[3]));
    expect(toast.error).toHaveBeenCalledTimes(2);

    await act(async () => fireEvent.click(items()[6]));
    expect(api.bulkUpdateSSHHosts).toHaveBeenLastCalledWith([1, 2], {
      folder: "",
      parentHostId: null,
    });
    await act(async () => fireEvent.click(items()[7]));
    expect(api.bulkUpdateSSHHosts).toHaveBeenLastCalledWith([1, 2], {
      folder: "Lab",
      parentHostId: null,
    });

    fireEvent.click(screen.getByText("slot.export"));
    expect(slotInvoke).toHaveBeenCalledWith(["1", "2"]);
    expect(view.onToggleSelectionMode).toHaveBeenCalledTimes(1);
    expect(row("host:1").selected).toBe(false);

    act(() => row("host:1").onToggleSelect());
    act(() => row("host:7").onToggleSelect());
    fireEvent.click(screen.getByText("hosts.connectSelected"));
    expect(view.onOpenTab).toHaveBeenCalledTimes(1);
    expect(view.onToggleSelectionMode).toHaveBeenCalledTimes(2);

    fireEvent.click(screen.getByText("hosts.cancelSelection"));
    expect(view.onToggleSelectionMode).toHaveBeenCalledTimes(3);
  });

  it("deletes the selection and counts failures", async () => {
    renderTree({ selectionMode: true });
    act(() => row("host:1").onToggleSelect());
    act(() => row("host:2").onToggleSelect());
    api.deleteSSHHost.mockResolvedValueOnce({});
    api.deleteSSHHost.mockRejectedValueOnce(new Error("no"));
    await act(async () =>
      fireEvent.click(screen.getByText("hosts.deleteSelected")),
    );
    await flush();
    expect(api.deleteSSHHost).toHaveBeenCalledTimes(2);
    expect(toast.success).toHaveBeenCalledWith("hosts.deletedCount", undefined);
    expect(toast.error).toHaveBeenCalledWith("hosts.failedToDeleteCount");
    expect(row("host:1").selected).toBe(false);

    act(() => row("host:3").onToggleSelect());
    api.deleteSSHHost.mockRejectedValueOnce(new Error("no"));
    toast.success.mockClear();
    await act(async () =>
      fireEvent.click(screen.getByText("hosts.deleteSelected")),
    );
    await flush();
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("clears the selection when selection mode ends", () => {
    const view = renderTree({ selectionMode: true });
    act(() => row("host:1").onToggleSelect());
    expect(row("host:1").selected).toBe(true);
    view.rerender(
      <SidebarTree
        onOpenTab={vi.fn()}
        onEditHost={vi.fn()}
        selectionMode={false}
        onToggleSelectionMode={vi.fn()}
      >
        {tree()}
      </SidebarTree>,
    );
    expect(row("host:1").selected).toBe(false);
  });
});
