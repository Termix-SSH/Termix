import {
  cleanup,
  fireEvent,
  render,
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
  tools: [{ tabType: "docker" }] as { tabType: string }[],
  tiles: [] as unknown[],
  access: vi.fn(async () => ({
    accessList: [{ username: "bob" }, { roleDisplayName: "Ops" }],
  })),
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/shell/controller/ShellControllerProvider", () => ({
  useShellController: () => ({
    hosts: { list: m.list, reload: m.reload },
    tabs: { open: m.open },
  }),
}));
vi.mock("@/lib/plugin-transport", () => ({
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
vi.mock("@/main-axios", () => ({ sshHostApi: { patch: m.patch } }));
vi.mock("@/lib/hosts-request-cache", () => ({
  invalidateHostsAndStatusCaches: vi.fn(),
}));
vi.mock("@/hooks/use-permissions", () => ({
  usePermissions: () => ({ has: () => true }),
}));
vi.mock("@/hooks/use-action-slot", () => ({ useActionSlot: () => m.tiles }));
vi.mock("@/components/foreign/ForeignSlot", () => ({
  ForeignSlot: ({ of: Of }: { of: () => React.ReactNode }) => <Of />,
  ForeignInteractive: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("@/lib/ServerStatusContext", () => ({
  useHostStatus: () => m.status,
  useServerStatus: () => ({
    statuses: new Map([[1, { status: "online", reason: m.reason }]]),
  }),
}));
vi.mock("@/sidebar/host-contributions", () => ({
  useHostActions: () => m.tools,
  hostActionsFor: (tools: unknown) => tools,
}));
vi.mock("@/sidebar/HostLeadingIcon", () => ({ HostLeadingIcon: () => null }));
vi.mock("@/features/classic-layout/sidebar/HostShareModal", () => ({
  HostShareModal: () => <div>share form</div>,
}));
vi.mock("@/api/dashboard-api", () => ({
  getRecentActivity: async () => [
    { hostId: 1, type: "terminal", timestamp: "2026-12-01T10:00:00Z" },
    { hostId: 2, type: "terminal", timestamp: "2026-12-01T11:00:00Z" },
  ],
}));
vi.mock("@/api/rbac-api", () => ({ getHostAccess: m.access }));
vi.mock("@/api/credentials-api", () => ({
  getCredentials: async () => [{ id: 5, name: "deploy key" }],
}));
vi.mock("@/sidebar/HostManagerData", () => ({
  mapCredentials: (list: unknown) => list,
}));
vi.mock("@/jobs", () => ({ useAppJobs: () => [] }));

import { HostOverview } from "@/hosts/HostOverview";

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
  m.tools = [{ tabType: "docker" }];
  m.tiles = [];
  vi.clearAllMocks();
});
afterEach(cleanup);

describe("HostOverview", () => {
  it("shows state, details and activity from what is already known", async () => {
    show();
    expect(await screen.findByText(/3 days/)).toBeTruthy();
    expect(screen.getByText("hostsPage.online | 3 days | hostsPage.load"));
    expect(await screen.findByText("deploy key")).toBeTruthy();
    expect(await screen.findByText("bob, Ops")).toBeTruthy();
    expect(screen.getByText("prod")).toBeTruthy();
    expect(screen.getByText("10.0.0.1:22")).toBeTruthy();
    expect(screen.getAllByText("terminal")).toHaveLength(1);
  });

  it("asks only for cached stats and cached containers on open", async () => {
    show();
    await waitFor(() => expect(m.calls).toHaveLength(3));
    expect(m.calls).toEqual(
      expect.arrayContaining([
        { plugin: "host-metrics", path: "/metrics/1", params: undefined },
        { plugin: "docker", path: "/tree", params: { hostId: 1, cached: 1 } },
        { plugin: "alerts", path: "/items", params: { limit: 50 } },
      ]),
    );
    const button = await screen.findByRole("button", {
      name: "hostsPage.showContainers",
    });
    await waitFor(() => expect(button.hasAttribute("disabled")).toBe(false));
    fireEvent.click(button);
    await waitFor(() =>
      expect(m.calls).toContainEqual({
        plugin: "docker",
        path: "/tree",
        params: { hostId: 1 },
      }),
    );
  });

  it("lists the first five containers and links to Docker", async () => {
    m.docker = Array.from({ length: 7 }, (_, i) => ({
      name: `c${i}`,
      state: "running",
    }));
    show();
    expect(await screen.findByText("c4")).toBeTruthy();
    expect(screen.queryByText("c5")).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: "hostsPage.openDocker" }),
    );
    expect(m.open).toHaveBeenCalledWith(m.list[0], "docker");
  });

  it("hides containers when Docker is off for the host", () => {
    m.tools = [];
    show();
    expect(screen.queryByText("hostsPage.containers")).toBeNull();
  });

  it("saves notes in place", async () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "common.edit" }));
    fireEvent.change(screen.getByRole("textbox", { name: "hostsPage.notes" }), {
      target: { value: "rack 5" },
    });
    fireEvent.click(screen.getByRole("button", { name: "common.save" }));
    await waitFor(() =>
      expect(m.patch).toHaveBeenCalledWith("/db/host/1/notes", {
        notes: "rack 5",
      }),
    );
    expect(m.reload).toHaveBeenCalled();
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

  it("opens sharing for a manage share", async () => {
    show({ isShared: true, permissionLevel: "manage" } as Partial<Host>);
    fireEvent.click(screen.getByRole("button", { name: "hosts.shareHost" }));
    expect(screen.getByText("share form")).toBeTruthy();
  });

  it("warns about a changed host key and shows offline hosts", async () => {
    m.reason = "host_key_changed";
    const view = show();
    expect(await screen.findByText(/hostKey.keyChangedWarning/)).toBeTruthy();
    view.unmount();
    m.reason = undefined;
    m.status = "offline";
    show();
    expect(await screen.findByText(/hostsPage.offline/)).toBeTruthy();
  });

  it("starts live tiles only after a click", () => {
    const tile = (pluginId: string, text: string) => ({
      actionId: text,
      pluginId,
      titleKey: text,
      kind: "component",
      component: () => <p>{text} body</p>,
    });
    m.tiles = [tile("host-metrics", "cpu"), tile("tunnels", "tunnels")];
    show();
    expect(screen.getByText("tunnels body")).toBeTruthy();
    expect(screen.queryByText("cpu body")).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: "hostsPage.showLiveCards" }),
    );
    expect(screen.getByText("cpu body")).toBeTruthy();
  });

  it("shows a lock note from a host lock plugin", () => {
    show({ lock: { pluginName: "Hosts Config", note: "from git" } } as never);
    expect(screen.getByText("Hosts Config | from git")).toBeTruthy();
  });
});
