import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import type { Tab } from "@/types/ui-types";

const m = vi.hoisted(() => ({
  manualCreate: true,
  pinned: [] as string[],
  tabs: [] as Tab[],
  openHostEditor: vi.fn(),
  setWidth: vi.fn(),
  setOpen: vi.fn(),
}));

vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app-api")>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/shell/controller/shell-context", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ...(await import("../mock-shell")).mockShellContext(() => ({
    hosts: { tree: null, list: [], loading: false, edit: vi.fn() },
    tabs: { list: m.tabs, activeId: null, connectHost: vi.fn() },
    callbacks: { openHostEditor: m.openHostEditor },
    regions: {
      left: {
        open: true,
        width: 240,
        setWidth: m.setWidth,
        setOpen: m.setOpen,
        startResize: vi.fn(),
        resetWidth: vi.fn(),
      },
    },
    isMobile: false,
    palette: { open: vi.fn() },
  })),
}));
vi.mock("@/hosts/use-host-policy", () => ({
  useHostPolicy: () => ({ manualCreate: m.manualCreate }),
}));
vi.mock("@/sidebar/HostsPanel", () => ({
  HostsPanel: (props: { onCloseSidebar?: () => void }) => (
    <div data-testid="hosts" onClick={props.onCloseSidebar} />
  ),
}));
vi.mock("@/shell/frame/pages", () => ({
  usePages: () => [],
  usePagePins: () => ({ pinned: m.pinned }),
}));
vi.mock("@/shell/frame/PageMenu", () => ({ PageMenu: () => null }));
vi.mock("@/shell/frame/PinnedPages", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/shell/frame/PinnedPages")>()),
  PinnedPages: () => null,
}));
vi.mock("@/shell/frame/SidebarFooter", () => ({
  Footer: () => null,
  Logo: () => null,
}));
vi.mock("@/shell/frame/find", () => ({ useFindSections: () => [] }));
vi.mock("@/shell/frame/FindList", () => ({
  FindList: () => null,
}));
vi.mock("@/shell/frame/use-find-keys", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useFindKeys: () => ({ onKeyDown: vi.fn() }),
}));

import { FrameSidebar } from "@/shell/frame/FrameSidebar";
import { createPane, createSplitState } from "@/shell/split/split-tree";
import { defaultLayout } from "@/types/layout-settings";

const DEFAULT_LAYOUT = defaultLayout();

describe("FrameSidebar", () => {
  beforeEach(() => {
    m.manualCreate = true;
    m.pinned = [];
    m.tabs = [];
    m.openHostEditor.mockClear();
  });

  it("opens the new host form with one click on +", () => {
    const onNavigate = vi.fn();
    render(<FrameSidebar layout={DEFAULT_LAYOUT} onNavigate={onNavigate} />);
    fireEvent.click(screen.getByRole("button", { name: "frame.addHost" }));
    expect(m.openHostEditor).toHaveBeenCalledTimes(1);
    expect(onNavigate).toHaveBeenCalled();
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("hides itself when the tree asks for it after opening a host", () => {
    render(<FrameSidebar layout={DEFAULT_LAYOUT} onNavigate={vi.fn()} />);
    fireEvent.click(screen.getByTestId("hosts"));
    expect(m.setOpen).toHaveBeenCalledWith(false);
  });

  it("sizes with the arrow keys", () => {
    render(<FrameSidebar layout={DEFAULT_LAYOUT} onNavigate={vi.fn()} />);
    const edge = screen.getByRole("separator", { name: "frame.resizeSidebar" });
    fireEvent.keyDown(edge, { key: "ArrowRight" });
    expect(m.setWidth).toHaveBeenCalledWith(250);
  });

  it("hides + when hosts cannot be added by hand", () => {
    m.manualCreate = false;
    render(<FrameSidebar layout={DEFAULT_LAYOUT} onNavigate={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "frame.addHost" })).toBeNull();
  });

  it("places the full-width sessions section below the pinned resize handle", () => {
    m.pinned = ["dashboard"];
    m.tabs = [
      {
        id: "split-1",
        instanceId: "split-1",
        label: "Split 1",
        type: "split-screen",
        openedAt: 0,
        split: createSplitState(createPane()),
      },
    ];
    render(<FrameSidebar layout={DEFAULT_LAYOUT} onNavigate={vi.fn()} />);
    const pinned = screen.getByTestId("pinned-pages");
    const handle = screen.getByRole("separator", {
      name: "frame.resizePinned",
    });
    const sessions = screen.getByTestId("open-sessions");
    expect(handle.parentElement).toBe(pinned.nextElementSibling);
    expect(sessions).toBe(handle.parentElement?.nextElementSibling);
    expect(sessions.getAttribute("data-edge")).toBe("top");
    expect(sessions.textContent).toContain("Split 1");
    expect(
      sessions.nextElementSibling?.contains(screen.getByTestId("hosts")),
    ).toBe(true);
  });
});
