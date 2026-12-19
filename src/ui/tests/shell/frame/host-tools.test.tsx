import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

const m = vi.hoisted(() => {
  const host = { id: "9", name: "Testing" };
  return {
    target: vi.fn(),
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
    hosts: { edit: vi.fn(), list: [m.host] },
    callbacks: { openRailView: vi.fn() },
  }),
}));
vi.mock("@/sidebar/host-contributions", () => ({
  useHostActions: () => [],
  hostActionsFor: () => [
    {
      id: "endpoint",
      titleKey: "Endpoint",
      label: () => "Status page",
      icon: () => null,
      items: () => [{ id: "status", label: "Status", run: m.target }],
    },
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
  ComponentSlot: ({
    slotId,
    props,
  }: {
    slotId: string;
    props: { lists: { id: string }[] };
  }) => <span data-testid={`slot-${slotId}`} data-lists={props.lists.length} />,
}));
vi.mock("@/shell/terminal-side-list", () => ({
  useCompanionDefs: () => [{ id: "snippets.snippets", titleKey: "Snippets" }],
  companionApplies: () => true,
  toggleCompanion: vi.fn(),
}));
vi.mock("@/shell/split/SplitLayoutMenu", () => ({
  SplitLayoutMenu: () => null,
}));
vi.mock("@/shell/frame/tool-drag", () => ({ useToolDrag: () => () => ({}) }));
vi.mock("@/shell/frame/open-page", () => ({
  frontTab: (list: unknown[]) => list[0],
}));
vi.mock("@/hosts/editor/host-permissions", () => ({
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

  it("runs a plugin tool with one target from More tools", () => {
    render(<HostTools side={false} />);
    openMore();
    fireEvent.click(screen.getByRole("menuitem", { name: "Status page" }));
    expect(m.target).toHaveBeenCalledWith(m.host, expect.anything());
  });

  it("gives a terminal tab the terminal menu with its side lists", () => {
    render(<HostTools side={false} />);
    const slot = screen.getByTestId("slot-terminal.tools");
    expect(slot.getAttribute("data-lists")).toBe("1");
  });

  it("lists this host's tabs only when it has more than one", () => {
    render(<HostTools side={false} />);
    openMore();
    expect(screen.queryByRole("menuitem", { name: "Testing" })).toBeNull();
  });

  it("shows no host tools for a plugin session on a made up host", () => {
    const fake = { id: "serial-1", name: "/dev/ttyUSB0 (9600)" };
    m.tabs.unshift({ id: "s1", type: "serial", host: fake, label: "Serial" });
    try {
      const { container } = render(<HostTools side={false} />);
      expect(container.innerHTML).toBe("");
    } finally {
      m.tabs.shift();
    }
  });
});
