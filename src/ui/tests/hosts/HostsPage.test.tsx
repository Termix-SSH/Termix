import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Host } from "@/types/ui-types";

const m = vi.hoisted(() => ({
  list: [] as Host[],
  loading: false,
  open: vi.fn(),
  connectHost: vi.fn(),
  openSingleton: vi.fn(),
  reload: vi.fn(async () => undefined),
  bulk: vi.fn(async () => ({ failed: 0 })),
  remove: vi.fn(async () => true),
  mobile: false,
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, opts?: { count?: number }) =>
      opts?.count === undefined ? key : `${key}:${opts.count}`,
  }),
}));
vi.mock("@/shell/controller/shell-context", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ...(await import("../shell/mock-shell")).mockShellContext(() => ({
    hosts: {
      list: m.list,
      loading: m.loading,
      reload: m.reload,
      edit: vi.fn(),
    },
    tabs: {
      open: m.open,
      connectHost: m.connectHost,
      openSingleton: m.openSingleton,
    },
  })),
}));
const status = vi.hoisted(() => ({
  offline: new Set<number>(),
  read: vi.fn(),
}));
vi.mock("@/lib/server-status", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useHostStatus: (id: number) => {
    status.read(id);
    return status.offline.has(id) ? "offline" : "online";
  },
}));
vi.mock("@/hooks/use-permissions", () => ({
  usePermissions: () => ({ has: () => true }),
}));
vi.mock("@/hosts/use-host-policy", () => ({
  useHostPolicy: () => ({ manualCreate: true }),
}));
vi.mock("@/api/ssh-host-management-api", () => ({
  bulkUpdateSSHHosts: m.bulk,
}));
vi.mock("@/trash/delete", () => ({ deleteHosts: m.remove }));
vi.mock("@/trash/TrashPage", () => ({
  TrashPage: ({ area }: { area: string }) => <div>trash of {area}</div>,
}));
vi.mock("@/components/surface/surface-hooks", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useConfirm: () => async () => true,
}));
vi.mock("@/features/session-sharing/SharedWithYou", () => ({
  SharedWithYou: ({ onOpen }: { onOpen: (share: object) => void }) => (
    <button onClick={() => onOpen({ shareId: "s1", hostName: "web-01" })}>
      shared session
    </button>
  ),
}));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => m.mobile }));
vi.mock("@/manage/manage-requests", () => ({ requestManage: vi.fn() }));
vi.mock("@/sidebar/HostLeadingIcon", () => ({ HostLeadingIcon: () => null }));
vi.mock("@/components/data-view/DataSlot", () => ({ DataSlot: () => null }));
vi.mock("@/shell/ActionSlot", () => ({
  ActionSlot: () => null,
  ComponentSlot: () => null,
}));
vi.mock("@/sidebar/tree/HostItem/HostMenu", () => ({
  HostMenu: () => <div>row menu</div>,
}));
vi.mock("@/hosts/HostShareModal", () => ({
  HostShareModal: (props: {
    host: Host | null;
    folder?: string;
    onClose: () => void;
  }) => (
    <div data-testid="share-view">
      {props.host?.name ?? props.folder}
      <button onClick={props.onClose}>close share</button>
    </div>
  ),
}));

vi.mock("@/hosts/sources/SourcesView", () => ({
  SourcesView: (props: { request: { view: string }; onClose: () => void }) => (
    <button onClick={props.onClose}>sources {props.request.view}</button>
  ),
}));

vi.mock("@/hosts/HostUpdateWatch", () => ({
  HostUpdateWatch: (props: {
    onChange: (updates: Map<number, object>) => void;
  }) => (
    <button
      onClick={() =>
        props.onChange(
          new Map([
            [1, { pending: 3, rebootNeeded: false }],
            [2, { pending: 0, rebootNeeded: true }],
          ]),
        )
      }
    >
      updates arrive
    </button>
  ),
}));

import { HostsPage } from "@/hosts/HostsPage";
import { requestSources } from "@/hosts/page-requests";
import { filterHosts, statSort } from "@/hosts/host-columns";
import { registerHostStats } from "@/hosts/host-stats";
import { clearShareRequest, requestShare } from "@/hosts/page-requests";

const host = (id: number, extra: Partial<Host> = {}) =>
  ({
    id: String(id),
    name: `host${String(id).padStart(3, "0")}`,
    ip: `10.0.0.${id}`,
    port: 22,
    username: "root",
    folder: id % 2 ? "odd" : "",
    tags: [],
    ...extra,
  }) as unknown as Host;

function openMenu(name: string) {
  const trigger = screen.getByRole("button", { name });
  fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
}

beforeEach(() => {
  // The app's Normal size; jsdom starts at 16px.
  document.documentElement.style.fontSize = "14px";
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  m.list = [];
  m.loading = false;
  m.mobile = false;
  status.offline.clear();
  localStorage.clear();
  vi.clearAllMocks();
});
afterEach(() => {
  act(() => clearShareRequest());
  cleanup();
  vi.unstubAllGlobals();
});

describe("HostsPage", () => {
  it("shows the empty state and the link server button with no hosts", () => {
    render(<HostsPage />);
    expect(screen.getByText("hostsPage.empty")).toBeTruthy();
    expect(screen.getByRole("button", { name: "hostsPage.linkServer" }));
    fireEvent.click(
      screen.getByRole("button", { name: "hostsPage.linkServer" }),
    );
    expect(m.openSingleton).toHaveBeenCalledWith(
      "settings",
      undefined,
      undefined,
      expect.objectContaining({ section: "plugin:sync" }),
    );
  });

  it("fits a 1280 wide window, so each row menu stays on screen", () => {
    m.list = [host(1)];
    render(<HostsPage />);
    // 1030px is left beside the sidebar; the select box and row menu take 80.
    const width = screen.getByRole("table").style.minWidth;
    expect(Number(/(\d+)px/.exec(width)![1])).toBeLessThanOrEqual(950);
  });

  it("draws 500 hosts and filters them by name, address and folder", () => {
    m.list = Array.from({ length: 500 }, (_, i) => host(i + 1));
    render(<HostsPage />);
    expect(screen.getAllByRole("row").length).toBeLessThan(501);
    fireEvent.change(screen.getByRole("searchbox"), {
      target: { value: "host25" },
    });
    expect(screen.getAllByRole("row")).toHaveLength(11);
    expect(filterHosts(m.list, "10.0.0.7 ").map((h) => h.id)).toEqual([
      "7",
      "70",
      "71",
      "72",
      "73",
      "74",
      "75",
      "76",
      "77",
      "78",
      "79",
    ]);
    expect(filterHosts(m.list, "odd")).toHaveLength(250);
  });

  it("shows a share picked in the sidebar as its own view", async () => {
    m.list = [host(1)];
    render(<HostsPage />);
    expect(screen.queryByTestId("share-view")).toBeNull();
    act(() => requestShare({ host: m.list[0] }));
    expect((await screen.findByTestId("share-view")).textContent).toContain(
      "host001",
    );
    fireEvent.click(screen.getByText("close share"));
    expect(screen.queryByTestId("share-view")).toBeNull();
    act(() => requestShare({ folder: "odd" }));
    expect((await screen.findByTestId("share-view")).textContent).toContain(
      "odd",
    );
  });

  it("opens a host on Enter or double click", () => {
    m.list = [host(1), host(2)];
    render(<HostsPage />);
    const row = screen.getByRole("row", { name: /host002/ });
    fireEvent.doubleClick(row);
    expect(m.open).toHaveBeenCalledWith(m.list[1], "host-overview");
    fireEvent.keyDown(row, { key: "Enter" });
    expect(m.open).toHaveBeenCalledTimes(2);
  });

  it("dims an offline host's name from that host's own status", () => {
    m.list = [host(1), host(2)];
    status.offline.add(2);
    render(<HostsPage />);
    expect(screen.getByText("host002").className).toContain("text-fg-dim");
    expect(screen.getByText("host001").className).not.toContain("text-fg-dim");
    expect(status.read).toHaveBeenCalledWith(2);
  });

  it("moves selected hosts to a folder and deletes them", async () => {
    m.list = [host(1), host(2), host(3)];
    render(<HostsPage />);
    const boxes = screen.getAllByRole("checkbox", {
      name: "common.selectRowNamed",
    });
    fireEvent.click(boxes[0]);
    fireEvent.click(boxes[2]);
    openMenu("hostsPage.selected:2");
    fireEvent.click(await screen.findByText("hostsPage.move"));
    fireEvent.change(screen.getByLabelText("hostsPage.moveCount:2"), {
      target: { value: "web" },
    });
    fireEvent.click(screen.getByRole("button", { name: "common.save" }));
    await waitFor(() =>
      expect(m.bulk).toHaveBeenCalledWith([1, 3], { folder: "web" }),
    );
    openMenu("hostsPage.selected:2");
    fireEvent.click(await screen.findByText("common.delete"));
    await waitFor(() => expect(m.remove).toHaveBeenCalledTimes(1));
    expect(m.remove).toHaveBeenCalledWith(expect.any(Function), [
      m.list[0],
      m.list[2],
    ]);
  });

  it("opens the trash", async () => {
    m.list = [host(1)];
    render(<HostsPage />);
    openMenu("hostsPage.more");
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "hostsPage.trash" }),
    );
    expect(await screen.findByText("trash of hosts")).toBeTruthy();
  });

  it("adds a tag to the selection", async () => {
    m.list = [host(1), host(2)];
    render(<HostsPage />);
    fireEvent.click(screen.getByRole("checkbox", { name: "common.selectAll" }));
    openMenu("hostsPage.selected:2");
    fireEvent.click(await screen.findByText("hostsPage.addTag"));
    fireEvent.change(screen.getByLabelText("hostsPage.addTagCount:2"), {
      target: { value: "prod" },
    });
    fireEvent.click(screen.getByRole("button", { name: "common.save" }));
    await waitFor(() =>
      expect(m.bulk).toHaveBeenCalledWith([1, 2], { addTags: ["prod"] }),
    );
  });

  it("selects a whole folder from its box and acts on those hosts", async () => {
    localStorage.setItem("termix.hosts.group", "1");
    m.list = [host(1), host(2), host(3), host(4), host(5)];
    render(<HostsPage />);
    expect(
      screen.getAllByRole("checkbox", { name: "common.selectGroup" }),
    ).toHaveLength(2);
    // "No folder" sorts before "odd", so the second box is the odd folder.
    const odd = screen.getAllByRole("checkbox", {
      name: "common.selectGroup",
    })[1];
    fireEvent.click(odd);
    expect(screen.getByRole("button", { name: "hostsPage.selected:3" }));
    openMenu("hostsPage.selected:3");
    fireEvent.click(await screen.findByText("hostsPage.move"));
    const field = screen.getByLabelText("hostsPage.moveCount:3");
    fireEvent.change(field, { target: { value: "web" } });
    fireEvent.submit(field.closest("form")!);
    await waitFor(() =>
      expect(m.bulk).toHaveBeenCalledWith([1, 3, 5], { folder: "web" }),
    );
    // A second click on the folder box clears it again.
    fireEvent.click(odd);
    expect(
      screen.queryByRole("button", { name: /hostsPage.selected/ }),
    ).toBeNull();
  });

  it("cancels a bulk step with Escape and moves to no folder when empty", async () => {
    m.list = [host(1), host(2)];
    render(<HostsPage />);
    fireEvent.click(screen.getByRole("checkbox", { name: "common.selectAll" }));
    openMenu("hostsPage.selected:2");
    fireEvent.click(await screen.findByText("hostsPage.move"));
    fireEvent.keyDown(screen.getByLabelText("hostsPage.moveCount:2"), {
      key: "Escape",
    });
    expect(screen.queryByLabelText("hostsPage.moveCount:2")).toBeNull();
    openMenu("hostsPage.selected:2");
    fireEvent.click(await screen.findByText("hostsPage.move"));
    fireEvent.click(screen.getByRole("button", { name: "common.save" }));
    await waitFor(() =>
      expect(m.bulk).toHaveBeenCalledWith([1, 2], { folder: "" }),
    );
  });

  it("offers Add host in the empty state", () => {
    render(<HostsPage />);
    expect(
      screen.getAllByRole("button", { name: "hosts.addHost" }).length,
    ).toBe(2);
  });

  it("keeps folder grouping and hidden columns between visits", async () => {
    m.list = [host(1), host(2)];
    const view = render(<HostsPage />);
    openMenu("hostsPage.view");
    fireEvent.click(await screen.findByText("hostsPage.group"));
    expect(localStorage.getItem("termix.hosts.group")).toBe("1");
    openMenu("hostsPage.view");
    fireEvent.click(
      await screen.findByRole("menuitemcheckbox", { name: "hostsPage.tags" }),
    );
    expect(localStorage.getItem("termix.hosts.hidden")).toBe("tags");
    view.unmount();
    render(<HostsPage />);
    expect(screen.getAllByText("odd")).toHaveLength(2);
    expect(screen.queryByText("hostsPage.tags")).toBeNull();
  });

  it("can show only hosts with updates or a restart waiting", async () => {
    m.list = [host(1), host(2), host(3)];
    render(<HostsPage />);
    openMenu("hostsPage.view");
    fireEvent.click(await screen.findByText("hostsPage.only.updates"));
    fireEvent.click(await screen.findByText("updates arrive"));
    expect(screen.getByText("host001")).toBeTruthy();
    expect(screen.queryByText("host002")).toBeNull();

    openMenu("hostsPage.view");
    fireEvent.click(await screen.findByText("hostsPage.only.restart"));
    expect(screen.queryByText("host001")).toBeNull();
    expect(screen.getByText("host002")).toBeTruthy();
    expect(screen.queryByText("host003")).toBeNull();
  });

  it("sorts stat columns by the cached sample only", () => {
    const off = registerHostStats({
      watch: () => () => {},
      get: (id) =>
        id === 1
          ? ({ cpu: { percent: 40 }, uptime: { seconds: 90 } } as never)
          : null,
    });
    expect(statSort(host(1), "cpu")).toBe(40);
    expect(statSort(host(1), "uptime")).toBe(90);
    expect(statSort(host(2), "cpu")).toBeUndefined();
    act(() => off());
    expect(statSort(host(1), "cpu")).toBeUndefined();
  });

  it("is a one column list with the address under the name on a phone", () => {
    m.mobile = true;
    m.list = [host(4)];
    render(<HostsPage />);
    // The checkbox, the name and the row menu.
    expect(screen.getAllByRole("columnheader")).toHaveLength(3);
    fireEvent.click(screen.getByRole("row", { name: /host004/ }));
    expect(m.open).toHaveBeenCalledWith(m.list[0], "host-overview");
    expect(screen.getByText("root@10.0.0.4")).toBeTruthy();
  });
});

it("shows the sources from its import menu, and when another screen asks", async () => {
  m.list = [host(1)];
  render(<HostsPage />);
  openMenu("hostsPage.more");
  fireEvent.click(await screen.findByText("hostSources.title"));
  fireEvent.click(await screen.findByText("sources list"));
  expect(screen.getByText("host001")).toBeTruthy();
  act(() => requestSources({ view: "edit", sourceId: 4 }));
  fireEvent.click(await screen.findByText("sources edit"));
  expect(screen.getByText("host001")).toBeTruthy();
});

it("opens a session someone shared in its own tab", () => {
  render(<HostsPage />);
  fireEvent.click(screen.getByText("shared session"));
  expect(m.openSingleton).toHaveBeenCalledWith(
    "shared",
    undefined,
    undefined,
    { shareId: "s1" },
    "web-01",
  );
});
