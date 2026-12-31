import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { TabProps, TermixApp } from "@/app-api";

const m = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(async () => ({})),
  confirm: vi.fn(async () => true),
  toast: vi.fn(),
  jobs: [] as unknown[],
  mobile: false,
  mayImport: true,
}));
vi.mock("sonner", () => ({ toast: { error: m.toast } }));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/app-api", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
  useHosts: () => ({ hosts: [{ id: "8", name: "web" }], loaded: true }),
}));
vi.mock("@/components/surface/surface-hooks", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useConfirm: () => m.confirm,
}));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => m.mobile }));
vi.mock("@/hooks/use-permissions", () => ({
  usePermissions: () => ({ has: () => m.mayImport }),
}));
vi.mock("@/jobs", () => ({ useAppJobs: () => m.jobs }));

import { setProxmoxApp } from "@/features/proxmox/api";
import { GuestsTab } from "@/features/proxmox/GuestsTab";

const items = [
  {
    vmid: 100,
    type: "qemu",
    name: "desk",
    node: "pve1",
    status: "stopped",
    hostId: null,
    hostName: null,
  },
  {
    vmid: 101,
    type: "lxc",
    name: "web",
    node: "pve2",
    status: "running",
    hostId: 8,
    hostName: "web host",
  },
  {
    vmid: 102,
    type: "qemu",
    name: "db",
    node: "pve1",
    status: "running",
    hostId: null,
    hostName: null,
  },
];
const shell = { openTab: vi.fn(), openSingletonTab: vi.fn() };
const host = { id: "7", name: "pve" };
const tab = (on: object = host) => (
  <GuestsTab
    {...({ host: on, isVisible: true, shell } as unknown as TabProps)}
  />
);
const row = (name: string) =>
  screen.getByText(name).closest<HTMLElement>("[role=row], tr")!;
const choose = async (name: string, action: string) => {
  fireEvent.contextMenu(screen.getByText(name));
  fireEvent.click(await screen.findByRole("menuitem", { name: action }));
};

beforeEach(() => {
  vi.clearAllMocks();
  m.jobs = [];
  m.mobile = false;
  m.mayImport = true;
  m.get.mockResolvedValue({ data: { items } });
  setProxmoxApp({
    api: { get: m.get, post: m.post },
    t: (key: string) => key,
  } as unknown as TermixApp);
});
afterEach(() => {
  cleanup();
  setProxmoxApp(null);
});

it("lists the guests with their state and host", async () => {
  render(tab());
  const web = (await screen.findByText("web")) && row("web");
  expect(m.get).toHaveBeenCalledWith("/guests/7/tree");
  for (const text of ["101", "type.lxc", "state.running", "pve2", "web host"])
    expect(within(web).getByText(text)).toBeTruthy();
  fireEvent.change(screen.getByRole("searchbox"), {
    target: { value: "pve1" },
  });
  expect(screen.queryByText("web")).toBeNull();
  expect(screen.getByText("desk")).toBeTruthy();
});

it("has no power or console on a host shared without edit access", async () => {
  render(tab({ ...host, isShared: true, permissionLevel: "view" }));
  await screen.findByText("web");
  for (const name of ["actions.console", "actions.start", "actions.shutdown"])
    expect(screen.queryByRole("button", { name })).toBeNull();
  await choose("web", "actions.openHost");
  expect(shell.openTab).toHaveBeenCalled();
});

it("shows this node's guests in a cluster until asked for all", async () => {
  localStorage.clear();
  m.get.mockResolvedValue({ data: { items, node: "pve1" } });
  render(tab());
  await screen.findByText("desk");
  expect(screen.queryByText("web")).toBeNull();
  fireEvent.click(screen.getByText("scope.cluster"));
  expect(screen.getByText("web")).toBeTruthy();
  cleanup();
  render(tab());
  expect(await screen.findByText("web")).toBeTruthy();
  localStorage.clear();
});

it("has no node choice when every guest is on this node", async () => {
  m.get.mockResolvedValue({ data: { items: [items[0]], node: "pve1" } });
  render(tab());
  await screen.findByText("desk");
  expect(screen.queryByText("scope.cluster")).toBeNull();
});

it("shuts down without a question and asks before a stop", async () => {
  render(tab());
  await screen.findByText("web");
  await choose("web", "actions.shutdown");
  await waitFor(() =>
    expect(m.post).toHaveBeenCalledWith("/guests/7/101/power/shutdown"),
  );
  expect(m.confirm).not.toHaveBeenCalled();
  m.confirm.mockResolvedValueOnce(false);
  await choose("web", "actions.stop");
  await waitFor(() => expect(m.confirm).toHaveBeenCalled());
  expect(m.post).toHaveBeenCalledTimes(1);
  await choose("web", "actions.reboot");
  await waitFor(() =>
    expect(m.post).toHaveBeenLastCalledWith("/guests/7/101/power/reboot"),
  );
  await choose("desk", "actions.start");
  await waitFor(() =>
    expect(m.post).toHaveBeenLastCalledWith("/guests/7/100/power/start"),
  );
  m.post.mockRejectedValueOnce(new Error("no"));
  await choose("desk", "actions.start");
  await waitFor(() => expect(m.toast).toHaveBeenCalledWith("errors.connect"));
});

it("opens a container in the terminal, and a VM as a screen or serial port", async () => {
  render(tab());
  await screen.findByText("web");
  await choose("web", "actions.console");
  expect(shell.openTab).toHaveBeenLastCalledWith(host, "proxmox-console", {
    label: "web",
    data: { hostId: 7, vmid: 101, name: "web", kind: "shell" },
    forceNewTab: true,
  });
  await choose("db", "actions.console");
  expect(shell.openTab).toHaveBeenLastCalledWith(
    host,
    "proxmox-screen",
    expect.objectContaining({
      data: { hostId: 7, vmid: 102, name: "db", kind: "screen" },
    }),
  );
  await choose("db", "actions.serial");
  expect(shell.openTab).toHaveBeenLastCalledWith(
    host,
    "proxmox-console",
    expect.objectContaining({
      data: { hostId: 7, vmid: 102, name: "db", kind: "serial" },
    }),
  );
  await choose("web", "actions.openHost");
  expect(shell.openTab).toHaveBeenLastCalledWith(
    expect.objectContaining({ id: "8" }),
    "host-overview",
  );
  // One that is off has no console to open.
  shell.openTab.mockClear();
  fireEvent.doubleClick(screen.getByText("desk"));
  expect(shell.openTab).not.toHaveBeenCalled();
  fireEvent.doubleClick(screen.getByText("db"));
  expect(shell.openTab).toHaveBeenCalledTimes(1);
});

it("shows a guest at work, and reads again when that is over", async () => {
  const job = {
    kind: "proxmox-power",
    hostIds: [7],
    state: "running",
    link: { data: { vmid: 101 } },
  };
  m.jobs = [job];
  const view = render(tab());
  expect(await screen.findByText("state.working")).toBeTruthy();
  m.jobs = [{ ...job, state: "done" }];
  view.rerender(tab());
  await waitFor(() => expect(m.get).toHaveBeenCalledTimes(2));
  expect(screen.queryByText("state.working")).toBeNull();
});

it("says why it could not be read, and tries again", async () => {
  m.get.mockRejectedValueOnce(new Error("no"));
  render(tab());
  expect(await screen.findByText("loadFailed")).toBeTruthy();
  fireEvent.click(screen.getByText("retry"));
  expect(await screen.findByText("web")).toBeTruthy();
});

it("says when there is no guest", async () => {
  m.get.mockResolvedValue({ data: { items: [] } });
  render(tab());
  expect(await screen.findByText("noGuests")).toBeTruthy();
});

it("imports for people who may add hosts", async () => {
  const view = render(tab());
  await screen.findByText("web");
  fireEvent.click(screen.getByText("import.action"));
  expect(shell.openSingletonTab).toHaveBeenCalledWith("hosts");
  m.mayImport = false;
  view.rerender(tab());
  expect(screen.queryByText("import.action")).toBeNull();
});

it("keeps the name and state on a phone", async () => {
  m.mobile = true;
  render(tab());
  await screen.findByText("web");
  expect(screen.queryByText("columns.node")).toBeNull();
  expect(screen.getAllByText("state.running")).toHaveLength(2);
});
