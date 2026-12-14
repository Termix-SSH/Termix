import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";

const m = vi.hoisted(() => ({
  isMobile: false,
  activeId: "",
  list: [] as Record<string, unknown>[],
}));

vi.mock("@/shell/controller/ShellControllerProvider", () => ({
  ShellConfirmCapture: () => null,
  useShellController: () => ({
    isMobile: m.isMobile,
    hosts: { list: [] },
    split: { summaries: [], activeFull: false },
    fullscreen: { active: false },
    tabs: { list: m.list, topLevel: m.list, activeId: m.activeId },
  }),
}));
vi.mock("@/features/classic-layout/InterfaceDefaultsSync", () => ({
  InterfaceDefaultsSync: () => null,
}));
vi.mock("@/features/classic-layout/shell/TabBar", () => ({
  TabBar: () => <div data-testid="tab-bar" />,
}));
vi.mock("@/shell/ActionSlot", () => ({ ComponentSlot: () => null }));
vi.mock("@/shell/stage/TabStage", () => ({
  TabStage: () => <div data-testid="stage" />,
}));
vi.mock("@/shell/frame/BottomBar", () => ({
  BottomBar: ({ phone }: { phone: boolean }) => (
    <div data-testid="bottom-bar" data-phone={phone} />
  ),
}));
vi.mock("@/shell/frame/FindOverlay", () => ({ FindOverlay: () => null }));
vi.mock("@/shell/frame/FrameSidebar", () => ({
  FrameSidebar: () => <aside data-testid="sidebar" />,
}));
vi.mock("@/shell/frame/SidebarFooter", () => ({
  PhoneHeader: ({ tree }: { tree: boolean }) => (
    <header data-testid="phone-header" data-tree={tree} />
  ),
}));
vi.mock("@/shell/frame/HostTools", () => ({
  HostTools: ({ side }: { side: boolean }) => (
    <div data-testid="host-tools" data-side={side} />
  ),
}));
vi.mock("@/api/ui-preferences-api", () => ({
  getUiPreferences: vi.fn(async () => ({})),
  saveUiPreferences: vi.fn(async () => undefined),
}));

import { AppFrame } from "@/shell/frame/AppFrame";
import {
  loadLayout,
  resetLayout,
  resetLayoutStore,
  setLayout,
} from "@/shell/layout/use-layout";

beforeEach(() => {
  m.isMobile = false;
  m.activeId = "";
  m.list = [];
  localStorage.clear();
  loadLayout("ada");
});
afterEach(() => resetLayoutStore());

describe("AppFrame", () => {
  it("is layout A by default: sidebar left, no tab bar, bottom bar", () => {
    render(<AppFrame />);
    expect(screen.getByTestId("sidebar")).toBeTruthy();
    expect(screen.queryByTestId("tab-bar")).toBeNull();
    expect(screen.getByTestId("bottom-bar")).toBeTruthy();
    expect(screen.getByTestId("host-tools").dataset.side).toBe("false");
    expect(
      screen.getByTestId("sidebar").parentElement?.className,
    ).not.toContain("flex-row-reverse");
  });

  it("applies each layout option at once and Reset brings A back", () => {
    render(<AppFrame />);
    act(() =>
      setLayout({
        tabBar: true,
        sidebarSide: "right",
        bottomBar: false,
        toolRow: "left",
      }),
    );
    expect(screen.getByTestId("tab-bar")).toBeTruthy();
    expect(screen.queryByTestId("bottom-bar")).toBeNull();
    expect(screen.getByTestId("host-tools").dataset.side).toBe("true");
    expect(screen.getByTestId("sidebar").parentElement?.className).toContain(
      "flex-row-reverse",
    );
    act(() => resetLayout());
    expect(screen.queryByTestId("tab-bar")).toBeNull();
    expect(screen.getByTestId("bottom-bar")).toBeTruthy();
  });

  it("keeps its own layout on a phone and leaves the tree for a tab", () => {
    m.isMobile = true;
    act(() => setLayout({ tabBar: true, bottomBar: false }));
    const { rerender } = render(<AppFrame />);
    expect(screen.queryByTestId("tab-bar")).toBeNull();
    expect(screen.getByTestId("bottom-bar").dataset.phone).toBe("true");
    expect(screen.getByTestId("phone-header").dataset.tree).toBe("true");
    expect(screen.getByTestId("sidebar")).toBeTruthy();
    m.activeId = "t1";
    rerender(<AppFrame />);
    expect(screen.getByTestId("phone-header").dataset.tree).toBe("false");
    expect(screen.queryByTestId("sidebar")).toBeNull();
  });
});
