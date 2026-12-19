import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

const m = vi.hoisted(() => ({
  manualCreate: true,
  openHostEditor: vi.fn(),
}));

vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app-api")>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/shell/controller/ShellControllerProvider", () => ({
  useShellController: () => ({
    hosts: { tree: null, list: [], loading: false, edit: vi.fn() },
    tabs: { list: [], activeId: null, connectHost: vi.fn() },
    callbacks: { openHostEditor: m.openHostEditor },
    regions: {
      left: {
        open: true,
        width: 16,
        startResize: vi.fn(),
        resetWidth: vi.fn(),
      },
    },
    isMobile: false,
    palette: { open: vi.fn() },
  }),
}));
vi.mock("@/features/classic-layout/sidebar/use-host-policy", () => ({
  useHostPolicy: () => ({ manualCreate: m.manualCreate }),
}));
vi.mock("@/features/classic-layout/sidebar/HostsPanel", () => ({
  HostsPanel: () => <div data-testid="hosts" />,
}));
vi.mock("@/shell/frame/pages", () => ({
  usePages: () => [],
  usePagePins: () => ({ pinned: [] }),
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
  useFindKeys: () => ({ onKeyDown: vi.fn() }),
}));

import { FrameSidebar } from "@/shell/frame/FrameSidebar";
import { defaultLayout } from "@/shell/layout/layout-settings";

const DEFAULT_LAYOUT = defaultLayout();

describe("FrameSidebar", () => {
  beforeEach(() => {
    m.manualCreate = true;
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

  it("hides + when hosts cannot be added by hand", () => {
    m.manualCreate = false;
    render(<FrameSidebar layout={DEFAULT_LAYOUT} onNavigate={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "frame.addHost" })).toBeNull();
  });
});
