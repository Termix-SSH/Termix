import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Host } from "@/types/ui-types";

const m = vi.hoisted(() => ({
  hosts: [] as Host[],
  isAdmin: false,
  paletteOpen: true,
  open: vi.fn(),
  connectHost: vi.fn(),
  openSingleton: vi.fn(),
  closePalette: vi.fn(),
  activity: vi.fn(async () => [] as unknown[]),
  groupRun: vi.fn(),
  target: null as null | { id: string; label: string },
}));

vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app-api")>()),
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) =>
      opts?.name ? `${key} ${opts.name}` : key,
  }),
}));
vi.mock("@/shell/controller/shell-context", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useShellController: () => ({
    isAdmin: m.isAdmin,
    hosts: { list: m.hosts, edit: vi.fn() },
    callbacks: {},
    palette: { isOpen: m.paletteOpen, close: m.closePalette },
    tabs: {
      list: [],
      activeId: "",
      targetTerminal: m.target,
      open: m.open,
      connectHost: m.connectHost,
      openSingleton: m.openSingleton,
    },
  }),
}));
vi.mock("@/shell/frame/pages", () => ({
  usePages: () => [
    {
      id: "dashboard",
      label: "Dashboard",
      group: "core",
      tabType: "dashboard",
    },
    { id: "hosts", label: "frame.allHosts", group: "core", tabType: "hosts" },
  ],
}));
vi.mock("@/registry/host-contributions", () => ({
  useHostActions: () => [],
  hostActionsFor: () => [],
  defaultConnectAction: () => undefined,
  runHostAction: vi.fn(),
}));
vi.mock("@/registry/palette-registry", () => ({
  usePaletteEntries: () => [],
  usePaletteGroups: () => [{ id: "snippets", titleKey: "Snippets" }],
  loadPaletteGroup: async () => [
    { id: "s1", title: "deploy app", needsTarget: true, run: m.groupRun },
  ],
  filterPaletteItems: (items: { title: string }[], needle: string) =>
    items.filter((item) => item.title.includes(needle)),
  paletteEntriesFor: () => [],
}));
vi.mock("@/api/dashboard-api", () => ({
  getRecentActivity: m.activity,
}));
vi.mock("@/registry/activity-types", () => ({
  activityTarget: () => ({ tab: "terminal" }),
}));
vi.mock("@/hosts/editor/host-permissions", () => ({
  canOpenHostEditor: () => false,
}));
vi.mock("@/api/ui-preferences-api", () => ({
  getUiPreferences: vi.fn(async () => ({})),
  saveUiPreferences: vi.fn(async () => undefined),
}));

import { FindOverlay } from "@/shell/frame/FindOverlay";
import { exactFirst, hostMatches } from "@/shell/frame/find";

function host(id: string, name: string, extra: Partial<Host> = {}): Host {
  return { id, name, ip: `192.0.2.${id}`, username: "u", ...extra } as Host;
}

beforeEach(() => {
  m.hosts = [];
  m.isAdmin = false;
  m.target = null;
  m.activity.mockResolvedValue([]);
  for (const fn of [m.open, m.connectHost, m.openSingleton, m.closePalette])
    fn.mockReset();
});

describe("hostMatches", () => {
  it("matches name, address, user, folder and tags", () => {
    const h = host("1", "nas", { folder: "Home", tags: ["backup"] });
    expect(hostMatches(h, "")).toBe(true);
    expect(hostMatches(h, "NAS")).toBe(true);
    expect(hostMatches(h, "192.0.2.1")).toBe(true);
    expect(hostMatches(h, "home")).toBe(true);
    expect(hostMatches(h, "back")).toBe(true);
    expect(hostMatches(h, "web")).toBe(false);
  });
});

describe("Find anything", () => {
  it.each(["renamed", "duplicate", "removed"])(
    "opens recent activity by host id when the host is %s",
    async (scenario) => {
      const other = host("2", "old-name");
      const target = host(
        "1",
        scenario === "renamed" ? "new-name" : "old-name",
      );
      m.hosts = scenario === "removed" ? [other] : [other, target];
      m.activity.mockResolvedValue([
        { id: 10, hostId: 1, hostName: "old-name", type: "terminal" },
      ]);
      render(<FindOverlay />);
      if (scenario === "removed") {
        await waitFor(() => expect(m.activity).toHaveBeenCalled());
        expect(screen.queryByText("commandPalette.recentActivity")).toBeNull();
        return;
      }
      await screen.findByText("commandPalette.recentActivity");
      fireEvent.click(screen.getAllByText("old-name")[0]);
      expect(m.open).toHaveBeenCalledWith(target, "terminal");
    },
  );

  it("finds hosts, pages and settings, and Enter runs the first", async () => {
    m.hosts = [host("1", "nas"), host("2", "web")];
    render(<FindOverlay />);
    const input = screen.getByRole("combobox");
    fireEvent.change(input, { target: { value: "nas" } });
    expect(screen.queryByText("web")).toBeNull();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(m.connectHost).toHaveBeenCalledWith(m.hosts[0]);
    expect(m.closePalette).toHaveBeenCalled();
    fireEvent.change(input, { target: { value: "dash" } });
    expect(screen.getByText("Dashboard")).toBeTruthy();
  });

  it("lists the Hosts page once", () => {
    render(<FindOverlay />);
    fireEvent.change(screen.getByRole("combobox"), {
      target: { value: "frame.allHosts" },
    });
    expect(screen.getAllByText("frame.allHosts")).toHaveLength(1);
  });

  it("greys out a snippet until a terminal is in front", async () => {
    render(<FindOverlay />);
    fireEvent.change(screen.getByRole("combobox"), {
      target: { value: "deploy" },
    });
    expect(await screen.findByText("frame.find.needsTerminal")).toBeTruthy();
  });

  it("names the terminal a snippet goes into", async () => {
    m.target = { id: "t1", label: "web" };
    render(<FindOverlay />);
    fireEvent.change(screen.getByRole("combobox"), {
      target: { value: "deploy" },
    });
    expect(await screen.findByText("frame.find.into web")).toBeTruthy();
  });

  it("puts focus back where it was when closed without a pick", () => {
    const outside = document.createElement("button");
    document.body.appendChild(outside);
    outside.focus();
    const { unmount } = render(<FindOverlay />);
    expect(document.activeElement).toBe(screen.getByRole("combobox"));
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "Escape" });
    expect(m.closePalette).toHaveBeenCalled();
    unmount();
    expect(document.activeElement).toBe(outside);
    outside.remove();
  });
});

describe("exactFirst", () => {
  const item = (label: string) => ({ id: label, label, run: () => {} });
  const list = (sections: { id: string; items: { label: string }[] }[]) =>
    sections.map((s) => [s.id, ...s.items.map((i) => i.label)]);

  it("puts what is called just like that first, but not docs", () => {
    const sections = [
      { id: "settings", label: "", items: [item("Alert popups")] },
      { id: "commands", label: "", items: [item("My alerts"), item("Alerts")] },
      { id: "docs", label: "", items: [item("Alerts")] },
    ];
    expect(list(exactFirst(sections, "alerts"))).toEqual([
      ["commands", "Alerts", "My alerts"],
      ["settings", "Alert popups"],
      ["docs", "Alerts"],
    ]);
    expect(list(exactFirst(sections, "alert"))).toEqual(list(sections));
  });
});
