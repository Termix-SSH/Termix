import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

const m = vi.hoisted(() => {
  const host = { id: "9", name: "Testing" };
  return {
    host,
    tabs: [{ id: "t1", type: "terminal", host, label: "Testing" }],
  };
});

vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app-api")>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/shell/controller/ShellControllerProvider", () => ({
  useShellController: () => ({
    tabs: {
      list: m.tabs,
      activeId: "t1",
      setActive: vi.fn(),
      connectHost: vi.fn(),
      refresh: vi.fn(),
      open: vi.fn(),
      handleFor: () => ({}),
    },
    split: { active: null, activeFull: false, handleAction: vi.fn() },
    hosts: { edit: vi.fn() },
    callbacks: { openRailView: vi.fn() },
  }),
}));
vi.mock("@/sidebar/host-contributions", () => ({
  useHostActions: () => [],
  hostActionsFor: () => [
    {
      id: "packages",
      titleKey: "Packages",
      icon: () => <svg data-testid="packages-icon" />,
      kind: "open",
      tabType: "packages",
      when: () => true,
    },
  ],
  runHostAction: vi.fn(),
}));
vi.mock("@/shell/ActionSlot", () => ({
  ActionSlot: ({
    slotId,
    renderItem,
  }: {
    slotId: string;
    renderItem?: (
      item: { actionId: string; titleKey: string },
      invoke: () => void,
    ) => React.ReactNode;
  }) =>
    slotId === "tab.menu" && renderItem ? (
      <>
        {renderItem(
          { actionId: "terminal.duplicateTab", titleKey: "dupe" },
          () => {},
        )}
        {renderItem({ actionId: "share.start", titleKey: "Share" }, () => {})}
      </>
    ) : null,
}));
vi.mock("@/shell/split/SplitLayoutMenu", () => ({
  SplitLayoutMenu: () => null,
}));
vi.mock("@/shell/frame/tool-drag", () => ({ useToolDrag: () => () => ({}) }));
vi.mock("@/shell/frame/open-page", () => ({
  frontTab: (list: unknown[]) => list[0],
}));
vi.mock("@/features/classic-layout/sidebar/host-permissions", () => ({
  canOpenHostEditor: () => true,
}));

import { HostTools } from "@/shell/frame/HostTools";

function openMore() {
  fireEvent.pointerDown(
    screen.getByRole("button", { name: "frame.moreTools" }),
    {
      button: 0,
      ctrlKey: false,
    },
  );
}

describe("HostTools more menu", () => {
  it("lists other tools with icons and one Duplicate tab", () => {
    render(<HostTools side={false} />);
    openMore();
    expect(screen.getByRole("menuitem", { name: "Packages" })).toBeTruthy();
    expect(screen.getByTestId("packages-icon")).toBeTruthy();
    expect(
      screen.getAllByRole("menuitem", { name: /frame.duplicateTab/ }),
    ).toHaveLength(1);
    expect(screen.queryByRole("menuitem", { name: "dupe" })).toBeNull();
    expect(screen.getByRole("menuitem", { name: "Share" })).toBeTruthy();
  });

  it("lists this host's tabs only when it has more than one", () => {
    render(<HostTools side={false} />);
    openMore();
    expect(screen.queryByRole("menuitem", { name: "Testing" })).toBeNull();
  });
});
