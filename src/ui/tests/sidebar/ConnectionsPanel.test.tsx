import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  render,
  screen,
  waitFor,
  act,
  cleanup,
  fireEvent,
} from "@testing-library/react";
import type { Tab } from "@/types/ui-types";
import { registerTabType, resetTabTypes } from "@/registry/tab-registry";
import type { ActiveSessionInfo } from "@/api/open-tabs-api";

const mainAxios = vi.hoisted(() => ({
  getActiveSessions: vi.fn(async () => [] as ActiveSessionInfo[]),
  deleteOpenTab: vi.fn(async () => {}),
}));

vi.mock("@/api/open-tabs-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/open-tabs-api")>()),
  getActiveSessions: mainAxios.getActiveSessions,
  deleteOpenTab: mainAxios.deleteOpenTab,
}));

vi.mock("react-i18next", async (importOriginal) => {
  const original = await importOriginal<Record<string, unknown>>();
  const merged: Record<string, unknown> = { ...original };
  const factories: Array<
    (importOriginal: <T = Record<string, unknown>>() => Promise<T>) => unknown
  > = [
    () => ({
      useTranslation: () => ({
        t: (key: string, opts?: Record<string, unknown>) =>
          opts ? `${key}:${JSON.stringify(opts)}` : key,
      }),
    }),
  ];
  for (const factory of factories) {
    Object.assign(
      merged,
      await factory((async () => ({ ...merged })) as never),
    );
  }
  return merged;
});
vi.mock("@/app-api", async (importOriginal) => {
  const original = await importOriginal<Record<string, unknown>>();
  const merged: Record<string, unknown> = { ...original };
  const factories: Array<
    (importOriginal: <T = Record<string, unknown>>() => Promise<T>) => unknown
  > = [
    () => ({
      useTranslation: () => ({
        t: (key: string, opts?: Record<string, unknown>) =>
          opts ? `${key}:${JSON.stringify(opts)}` : key,
      }),
    }),
  ];
  for (const factory of factories) {
    Object.assign(
      merged,
      await factory((async () => ({ ...merged })) as never),
    );
  }
  return merged;
});

import { ConnectionsPanel } from "@/sidebar/ConnectionsPanel";
import {
  registerSlotContribution,
  resetActionRegistry,
} from "@/plugin-host/testing-host";

beforeEach(() => {
  mainAxios.getActiveSessions.mockReset();
  mainAxios.getActiveSessions.mockResolvedValue([]);
  mainAxios.deleteOpenTab.mockReset();
  resetActionRegistry();
});

afterEach(() => {
  cleanup();
  resetTabTypes();
});

function renderPanel() {
  return render(
    <ConnectionsPanel
      tabs={[]}
      activeTabId=""
      allHosts={[]}
      backgroundTabRecords={[]}
      onSwitchToTab={() => {}}
      onCloseTab={() => {}}
      onReopenTab={() => {}}
      onForgetBackground={() => {}}
    />,
  );
}

describe("ConnectionsPanel - plugin sections", () => {
  it("renders what plugins add to connections.sections, even with no tabs", async () => {
    const Section = vi.fn(({ search }: { search?: string }) => (
      <div>plugin section {JSON.stringify(search)}</div>
    ));
    registerSlotContribution("connections.sections", {
      actionId: "demo.section",
      titleKey: "demo.section",
      kind: "component",
      component: Section as never,
    });

    renderPanel();

    await waitFor(() => {
      expect(screen.getByText('plugin section ""')).toBeTruthy();
    });
    expect(screen.getByText("connections.noConnections")).toBeTruthy();
  });

  it("renders only the empty state without plugin sections", async () => {
    renderPanel();
    await waitFor(() => {
      expect(mainAxios.getActiveSessions).toHaveBeenCalled();
    });
    expect(screen.getByText("connections.noConnections")).toBeTruthy();
  });
});

describe("ConnectionsPanel - rows", () => {
  const Empty = () => null;
  const tab: Tab = {
    id: "t1",
    instanceId: "i1",
    type: "terminal",
    label: "web",
    openedAt: Date.now(),
  };
  const record = {
    id: "r1",
    userId: "u",
    tabType: "terminal",
    hostId: null,
    label: "db",
    tabOrder: 0,
    backendSessionId: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  function renderRows(props: Partial<Parameters<typeof ConnectionsPanel>[0]>) {
    registerTabType({
      id: "terminal",
      component: Empty,
      persistent: true,
      titleKey: "nav.terminal",
    });
    return render(
      <ConnectionsPanel
        tabs={[tab]}
        activeTabId=""
        allHosts={[]}
        backgroundTabRecords={[record]}
        onSwitchToTab={() => {}}
        onCloseTab={() => {}}
        onReopenTab={() => {}}
        onForgetBackground={() => {}}
        onRenameTab={() => {}}
        {...props}
      />,
    );
  }

  it("groups open and background sessions with one close button each", () => {
    renderRows({});
    expect(screen.getByText("connections.sectionOpen")).toBeTruthy();
    expect(screen.getByText("connections.sectionBackground")).toBeTruthy();
    expect(
      screen.getByText('connections.backgroundDesc:{"minutes":30}'),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "common.close" })).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "connections.forget" }),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "connections.rename" })).toBe(
      null,
    );
  });

  it("drops the drag when a touch turns into a scroll", () => {
    const onReorderTabs = vi.fn();
    renderRows({
      tabs: [tab, { ...tab, id: "t2", instanceId: "i2", label: "two" }],
      backgroundTabRecords: [],
      onReorderTabs,
    });
    const rowOf = (name: string) =>
      screen.getByText(name).closest("[aria-keyshortcuts]") as HTMLElement;
    const place = (name: string, top: number) =>
      vi
        .spyOn(rowOf(name), "getBoundingClientRect")
        .mockReturnValue({ top, bottom: top + 40 } as DOMRect);
    place("web", 0);
    place("two", 40);
    const pointer = (type: string, clientY: number) =>
      act(() => {
        fireEvent(window, new MouseEvent(type, { bubbles: true, clientY }));
      });
    fireEvent.pointerDown(rowOf("web"), { button: 0, clientY: 10 });
    pointer("pointermove", 30);
    pointer("pointercancel", 30);
    // A later tap elsewhere must not finish that drag.
    pointer("pointerup", 60);
    expect(onReorderTabs).not.toHaveBeenCalled();
  });

  it("closes an open row with Delete or a middle click", () => {
    const onCloseTab = vi.fn();
    renderRows({ onCloseTab, backgroundTabRecords: [] });
    const row = screen.getByText("web").closest("[aria-keyshortcuts]")!;
    fireEvent.keyDown(row, { key: "Delete" });
    fireEvent(row, new MouseEvent("auxclick", { bubbles: true, button: 1 }));
    expect(onCloseTab.mock.calls).toEqual([["t1"], ["t1"]]);
  });

  it("keeps show, rename and close in the row menu", async () => {
    const onSwitchToTab = vi.fn();
    const onCloseTab = vi.fn();
    renderRows({ onSwitchToTab, onCloseTab, backgroundTabRecords: [] });
    fireEvent.contextMenu(screen.getByText("web"));
    const items = await screen.findAllByRole("menuitem");
    expect(items.map((item) => item.textContent)).toEqual([
      "connections.show",
      "connections.rename",
      "common.close",
    ]);
    fireEvent.click(items[0]);
    expect(onSwitchToTab).toHaveBeenCalledWith("t1");
  });

  it("moves a session from the row menu", async () => {
    const onReorderTabs = vi.fn();
    const second = { ...tab, id: "t2", instanceId: "i2", label: "mail" };
    renderRows({
      tabs: [tab, second],
      onReorderTabs,
      backgroundTabRecords: [],
    });
    fireEvent.contextMenu(screen.getByText("mail"));
    expect(screen.queryByText("common.moveDown")).toBeNull();
    fireEvent.click(await screen.findByText("common.moveUp"));
    expect(onReorderTabs.mock.calls[0][0].map((item: Tab) => item.id)).toEqual([
      "t2",
      "t1",
    ]);
  });

  it("renames from the row menu", async () => {
    const onRenameTab = vi.fn();
    renderRows({ onRenameTab, backgroundTabRecords: [] });
    fireEvent.contextMenu(screen.getByText("web"));
    fireEvent.click(
      (await screen.findAllByRole("menuitem")).find(
        (item) => item.textContent === "connections.rename",
      )!,
    );
    const input = await screen.findByRole("textbox", {
      name: "connections.rename",
    });
    fireEvent.change(input, { target: { value: "web 2" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onRenameTab).toHaveBeenCalledWith("t1", "web 2");
  });

  it("offers Reconnect for a background session", async () => {
    const onReopenTab = vi.fn();
    renderRows({ onReopenTab, tabs: [] });
    fireEvent.contextMenu(screen.getByText("db"));
    const items = await screen.findAllByRole("menuitem");
    expect(items.map((item) => item.textContent)).toEqual([
      "connections.reconnect",
      "connections.forget",
    ]);
    fireEvent.click(items[0]);
    expect(onReopenTab).toHaveBeenCalledWith(record, null);
  });
});
