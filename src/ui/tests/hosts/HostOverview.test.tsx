import {
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Host } from "@/types/ui-types";
import type { TabProps } from "@/app-api";

const m = vi.hoisted(() => ({
  list: [] as Host[],
  calls: [] as { plugin: string; path: string; params?: unknown }[],
  docker: null as { name: string; state: string }[] | null,
  patch: vi.fn(async () => ({})),
  reload: vi.fn(async () => undefined),
  open: vi.fn(),
  status: "online" as string | null,
  reason: undefined as string | undefined,
  tools: [] as unknown[],
  run: vi.fn(),
  editHost: vi.fn(),
  confirm: vi.fn(async () => true),
  tiles: [] as unknown[],
  tabs: [] as unknown[],
  handle: null as unknown,
  connections: vi.fn(async (): Promise<unknown[]> => []),
  openSingleton: vi.fn(),
  source: vi.fn(async (): Promise<unknown> => null),
  access: vi.fn(async () => ({
    accessList: [{ username: "bob" }, { roleDisplayName: "Ops" }],
  })),
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/shell/controller/shell-context", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ...(await import("../shell/mock-shell")).mockShellContext(() => ({
    hosts: { list: m.list, reload: m.reload },
    tabs: {
      open: m.open,
      openSingleton: m.openSingleton,
      list: m.tabs,
      handleFor: () => m.handle,
    },
    callbacks: { editHost: m.editHost },
  })),
}));
vi.mock("@/api/plugin-transport", () => ({
  createPluginApi: (plugin: string) => ({
    get: async (path: string, config?: { params?: unknown }) => {
      m.calls.push({ plugin, path, params: config?.params });
      if (plugin === "docker") return { data: { items: m.docker } };
      if (plugin === "alerts") return { data: { items: [] } };
      return {
        data: { uptime: { formatted: "3 days" }, cpu: { load: [0.5] } },
      };
    },
  }),
}));
vi.mock("@/api/client", () => ({ sshHostApi: { patch: m.patch } }));
vi.mock("@/api/hosts-request-cache", () => ({
  invalidateHostsAndStatusCaches: vi.fn(),
}));
vi.mock("@/hooks/use-permissions", () => ({
  usePermissions: () => ({ has: () => true }),
}));
vi.mock("@/hooks/use-action-slot", () => ({
  useActionSlot: (slot: string) => (slot === "host-page.tiles" ? m.tiles : []),
}));
vi.mock("@/lib/server-status", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useHostStatus: () => m.status,
  useHostKeyChanged: () => m.reason === "host_key_changed",
}));
vi.mock("@/registry/host-contributions", () => ({
  useHostActions: () => m.tools,
  hostActionsFor: (tools: unknown) => tools,
  runHostAction: m.run,
}));
vi.mock("@/components/surface/surface-scope", () => ({
  InlineView: ({ children, footer }: Record<string, React.ReactNode>) => (
    <div>
      {children}
      {footer}
    </div>
  ),
}));
vi.mock("@/components/surface/surface-hooks", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useConfirm: () => m.confirm,
}));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => false }));
vi.mock("@/sidebar/HostLeadingIcon", () => ({ HostLeadingIcon: () => null }));
vi.mock("@/hosts/HostShareModal", () => ({
  HostShareModal: () => <div>share form</div>,
}));
vi.mock("@/api/dashboard-api", () => ({
  getRecentActivity: async () => [
    { hostId: 1, type: "terminal", timestamp: "2026-12-01T10:00:00Z" },
    { hostId: 2, type: "terminal", timestamp: "2026-12-01T11:00:00Z" },
  ],
}));
vi.mock("@/api/connection-details-api", () => ({
  getConnectionDetails: m.connections,
}));
vi.mock("@/api/host-sources-api", () => ({ getSourceOfHost: m.source }));
vi.mock("@/api/rbac-api", () => ({ getHostAccess: m.access }));
vi.mock("@/api/credentials-api", () => ({
  getCredentials: async () => [{ id: 5, name: "deploy key" }],
}));
vi.mock("@/sidebar/HostManagerData", () => ({
  mapCredentials: (list: unknown) => list,
}));
vi.mock("@/jobs", () => ({ useAppJobs: () => [] }));

import { HostOverview } from "@/hosts/HostOverview";
import { registerHostSection } from "@/registry/host-sections";
import { useSourcesRequest } from "@/hosts/page-requests";

const dockerTool = {
  id: "docker",
  tabType: "docker",
  titleKey: "docker.title",
  icon: () => null,
};

const base = {
  id: "1",
  name: "web",
  ip: "10.0.0.1",
  port: 22,
  username: "root",
  credentialId: 5,
  tags: ["prod"],
  notes: "rack 4",
  isShared: false,
} as unknown as Host;

function show(extra: Partial<Host> = {}) {
  m.list = [{ ...base, ...extra } as Host];
  return render(
    <HostOverview
      {...({ host: m.list[0], isVisible: true } as unknown as TabProps)}
    />,
  );
}

beforeEach(() => {
  m.calls = [];
  m.docker = null;
  m.status = "online";
  m.reason = undefined;
  m.tools = [dockerTool];
  m.tiles = [];
  m.tabs = [];
  m.handle = null;
  vi.clearAllMocks();
});
afterEach(cleanup);

describe("HostOverview", () => {
  it("keeps the overview mounted when another tool is selected", async () => {
    const view = show();
    await screen.findByText("3 days");
    const props = { host: m.list[0], isVisible: false } as unknown as TabProps;
    view.rerender(<HostOverview {...props} />);
    view.rerender(<HostOverview {...props} isVisible />);
    expect(screen.getByText("3 days")).toBeTruthy();
    expect(m.calls.filter((call) => call.path === "/metrics/1")).toHaveLength(
      1,
    );
  });

  it("shows state, details and activity from what is already known", async () => {
    show();
    expect(await screen.findByText("3 days")).toBeTruthy();
    expect(screen.getByText("0.50")).toBeTruthy();
    expect(screen.getByText("hostsPage.online")).toBeTruthy();
    expect(await screen.findByText("deploy key")).toBeTruthy();
    expect(await screen.findByText("bob, Ops")).toBeTruthy();
    expect(screen.getByText("prod")).toBeTruthy();
    expect(screen.getByText("10.0.0.1")).toBeTruthy();
    expect(screen.getByText("hosts.port").nextElementSibling?.textContent).toBe(
      "22",
    );
    expect(
      screen.getByText("hosts.username").nextElementSibling?.textContent,
    ).toBe("root");
    const lastFact = screen.getByText("bob, Ops").parentElement;
    expect(lastFact?.classList.contains("line-b")).toBe(true);
    expect(lastFact?.classList.contains("last:border-b-0")).toBe(false);
    expect(screen.getAllByText("terminal")).toHaveLength(1);
  });

  it("reads cached stats and cached containers first", async () => {
    show();
    await waitFor(() =>
      expect(m.calls).toEqual(
        expect.arrayContaining([
          { plugin: "host-metrics", path: "/metrics/1", params: undefined },
          {
            plugin: "docker",
            path: "/tree",
            params: { hostId: 1, cached: 1 },
          },
        ]),
      ),
    );
    await waitFor(() =>
      expect(m.calls).toContainEqual({
        plugin: "docker",
        path: "/tree",
        params: { hostId: 1 },
      }),
    );
  });

  it("lists containers and links to Docker", async () => {
    m.docker = Array.from({ length: 9 }, (_, i) => ({
      name: `c${i}`,
      state: "running",
    }));
    show();
    expect(await screen.findByText("c7")).toBeTruthy();
    expect(screen.queryByText("c8")).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: "hostsPage.openDocker" }),
    );
    expect(m.open).toHaveBeenCalledWith(m.list[0], "docker");
  });

  it("runs a tool from the tools card", () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "docker.title" }));
    expect(m.run).toHaveBeenCalledWith(
      dockerTool,
      m.list[0],
      expect.objectContaining({ editHost: m.editHost }),
    );
  });

  it("hides containers when Docker is off for the host", () => {
    m.tools = [];
    show();
    expect(screen.queryByText("hostsPage.containers")).toBeNull();
    expect(screen.getByText("hostsPage.noTools")).toBeTruthy();
  });

  it("saves notes in place", async () => {
    show();
    const notes = screen.getAllByRole("button", { name: "common.edit" });
    fireEvent.click(notes[notes.length - 1]);
    fireEvent.change(screen.getByRole("textbox", { name: "hostsPage.notes" }), {
      target: { value: "rack 5" },
    });
    fireEvent.click(screen.getByRole("button", { name: "common.save" }));
    await waitFor(() =>
      expect(m.patch).toHaveBeenCalledWith("/db/host/1/notes", {
        notes: "rack 5",
        base: "rack 4",
      }),
    );
    expect(m.reload).toHaveBeenCalled();
  });

  it("asks which notes to keep when someone else saved them too", async () => {
    show();
    const edit = screen.getAllByRole("button", { name: "common.edit" });
    fireEvent.click(edit[edit.length - 1]);
    fireEvent.change(screen.getByRole("textbox", { name: "hostsPage.notes" }), {
      target: { value: "mine" },
    });
    m.patch.mockRejectedValueOnce({
      response: {
        data: {
          code: "EDIT_CONFLICT",
          changed: ["notes"],
          current: { notes: "theirs" },
        },
      },
    });
    fireEvent.click(screen.getByRole("button", { name: "common.save" }));
    fireEvent.click(
      await screen.findByRole("radio", { name: "editConflict.keepMine" }),
    );
    expect(screen.getByText("theirs")).toBeTruthy();
    const save = screen
      .getAllByRole<HTMLButtonElement>("button", { name: "common.save" })
      .find((button) => !button.disabled)!;
    fireEvent.click(save);
    await waitFor(() =>
      expect(m.patch).toHaveBeenLastCalledWith("/db/host/1/notes", {
        notes: "mine",
        base: "theirs",
      }),
    );
  });

  it("opens the host editor from the details card", () => {
    show();
    fireEvent.click(screen.getAllByRole("button", { name: "common.edit" })[0]);
    expect(m.editHost).toHaveBeenCalledWith(1);
  });

  it("is read only for a view share and names the owner", async () => {
    show({
      isShared: true,
      permissionLevel: "view",
      ownerUsername: "alice",
    } as Partial<Host>);
    expect(await screen.findByText("alice")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "common.edit" })).toBeNull();
    expect(
      screen.queryByRole("button", { name: "hosts.shareHost" }),
    ).toBeNull();
    expect(m.access).not.toHaveBeenCalled();
  });

  it("does not show the id of a jump host that isn't shared", async () => {
    show({ jumpHosts: [{ hostId: "4711" }] } as Partial<Host>);
    expect(await screen.findByText("hostsPage.hiddenJump")).toBeTruthy();
    expect(screen.queryByText(/4711/)).toBeNull();
  });

  it("opens sharing for a manage share", async () => {
    show({ isShared: true, permissionLevel: "manage" } as Partial<Host>);
    fireEvent.click(
      await screen.findByRole("button", { name: "hosts.shareHost" }),
    );
    expect(screen.getByText("share form")).toBeTruthy();
  });

  it("warns about a changed host key and shows offline hosts", async () => {
    m.reason = "host_key_changed";
    const view = show();
    expect(await screen.findByText("hostKey.keyChangedWarning")).toBeTruthy();
    view.unmount();
    m.reason = undefined;
    m.status = "offline";
    show();
    expect(await screen.findByText("hostsPage.offline")).toBeTruthy();
  });

  it("shows live tiles by default and leaves the extra ones in the add list", () => {
    const tile = (pluginId: string, actionId: string) => ({
      actionId,
      pluginId,
      titleKey: actionId,
      kind: "component",
      component: () => <p>{actionId} body</p>,
    });
    m.tiles = [
      tile("host-metrics", "host-metrics.cpu"),
      tile("host-metrics", "host-metrics.swap"),
      tile("tunnels", "tunnels.list"),
    ];
    show();
    expect(screen.getByText("host-metrics.cpu body")).toBeTruthy();
    expect(screen.getByText("tunnels.list body")).toBeTruthy();
    expect(screen.queryByText("host-metrics.swap body")).toBeNull();
  });

  it("shows a card a plugin adds, on the hosts it is for", () => {
    const drop = registerHostSection({
      id: "acme.rack",
      pluginId: "acme",
      titleKey: "acme:rack",
      when: (host) => host.name === "web",
      component: ({ host }) => <p>rack of {host.name}</p>,
    });
    try {
      const view = show();
      expect(screen.getByText("acme:rack")).toBeTruthy();
      expect(screen.getByText("rack of web")).toBeTruthy();
      view.unmount();
      show({ name: "db" } as Partial<Host>);
      expect(screen.queryByText("acme:rack")).toBeNull();
    } finally {
      drop();
    }
  });

  it("edits the shared layout and keeps a host's own layout apart", async () => {
    show();
    fireEvent.click(
      screen.getByRole("button", { name: "dashboard.edit.start" }),
    );
    const own = screen.getByRole("switch", { name: "hostsPage.onlyThisHost" });
    expect(own.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(own);
    await waitFor(() => expect(own.getAttribute("aria-checked")).toBe("true"));
    expect(m.confirm).not.toHaveBeenCalled();
    fireEvent.click(own);
    await waitFor(() => expect(own.getAttribute("aria-checked")).toBe("false"));
    expect(m.confirm).toHaveBeenCalledWith(
      expect.objectContaining({ title: "hostsPage.overviewUseShared" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "tileGrid.reset" }));
    await waitFor(() =>
      expect(m.confirm).toHaveBeenLastCalledWith(
        expect.objectContaining({ title: "hostsPage.overviewResetShared" }),
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: "tileGrid.done" }));
    expect(
      screen.getByRole("button", { name: "dashboard.edit.start" }),
    ).toBeTruthy();
  });

  it("lists open connections when the host has a terminal", async () => {
    m.tools = [{ ...dockerTool, id: "terminal", tabType: "terminal" }];
    m.tabs = [{ id: "t1", type: "terminal", host: { id: "1" } }];
    const connectionDetails = vi.fn(async () => null);
    m.handle = { connectionDetails };
    show();
    expect(screen.getByText("hostsPage.openConnections")).toBeTruthy();
    expect(await screen.findByText("connectionDetails.none")).toBeTruthy();
    expect(connectionDetails).toHaveBeenCalled();
    expect(m.connections).toHaveBeenCalledWith(1);
  });

  it("has no connection card without a terminal", () => {
    show();
    expect(screen.queryByText("hostsPage.openConnections")).toBeNull();
  });

  it("shows a lock note from a host lock plugin", () => {
    show({ lock: { pluginName: "Hosts Config", note: "from git" } } as never);
    expect(screen.getByText("Hosts Config | from git")).toBeTruthy();
  });
});

describe("the source of a host", () => {
  it("is shown with a link that opens it", async () => {
    m.source.mockResolvedValueOnce({
      sourceId: 3,
      name: "Lab nodes",
      type: "fake",
      gone: true,
    });
    show();
    fireEvent.click(await screen.findByText("Lab nodes"));
    expect(screen.getByText("hostSources.goneHost")).toBeTruthy();
    expect(m.openSingleton).toHaveBeenCalledWith("hosts");
    const { result } = renderHook(() => useSourcesRequest());
    expect(result.current).toEqual({ view: "edit", sourceId: 3 });
  });

  it("is not asked for on a shared host", async () => {
    show({ isShared: true });
    await waitFor(() => expect(m.calls.length).toBeGreaterThan(0));
    expect(m.source).not.toHaveBeenCalled();
  });
});
