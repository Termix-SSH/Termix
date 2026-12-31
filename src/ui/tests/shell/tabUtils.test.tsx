import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { renderTabContent } from "@/shell/tabUtils";
import { registerPanel, resetPanels } from "@/registry/panel-registry";
import {
  registerTabType,
  resetTabTypes,
  type TabShellCallbacks,
} from "@/registry/tab-registry";
import {
  promotableIds,
  registerRailItem,
  resetRegisteredRailItems,
} from "@/sidebar/rail-items";
import type { Tab } from "@/types/ui-types";

const shell = {} as TabShellCallbacks;

function tabOf(type: string): Tab {
  return { id: type, instanceId: type, type, label: type } as Tab;
}

afterEach(() => {
  cleanup();
  resetPanels();
  resetTabTypes();
  resetRegisteredRailItems();
});

describe("renderTabContent", () => {
  it("shows a rail panel as a tab when no tab type is registered", () => {
    const Panel = vi.fn(({ placement }: { placement: string }) => (
      <div>panel in {placement}</div>
    ));
    registerPanel({ id: "history", component: Panel });

    render(<>{renderTabContent(tabOf("history"), { shell })}</>);

    expect(screen.getByText("panel in tab")).toBeInTheDocument();
  });

  it("prefers a registered tab type over the panel", () => {
    registerPanel({ id: "ai", component: () => <div>panel</div> });
    registerTabType({ id: "ai", component: () => <div>tab</div> });

    render(<>{renderTabContent(tabOf("ai"), { shell })}</>);

    expect(screen.getByText("tab")).toBeInTheDocument();
    expect(screen.queryByText("panel")).toBeNull();
  });

  it("opens the rail panel before starting a session with the same type", () => {
    registerPanel({ id: "device", component: () => <div>choose device</div> });
    registerRailItem({
      id: "device",
      labelKey: "device",
      icon: () => null,
    } as never);
    registerTabType({ id: "device", component: () => <div>connected</div> });
    const tab = tabOf("device");
    const view = render(<>{renderTabContent(tab, { shell })}</>);
    expect(screen.getByText("choose device")).toBeInTheDocument();
    view.rerender(
      <>{renderTabContent({ ...tab, data: { port: 1 } }, { shell })}</>,
    );
    expect(screen.getByText("connected")).toBeInTheDocument();
  });

  it("draws nothing for the home tab when no layout gave it a type", () => {
    expect(renderTabContent(tabOf("dashboard"), { shell })).toBeNull();
  });
});

describe("promotableIds", () => {
  it("only offers items that have a tab or a panel to show", () => {
    registerRailItem({
      id: "history",
      icon: () => null,
      labelKey: "x",
      promotable: true,
    } as never);
    registerRailItem({
      id: "orphan",
      icon: () => null,
      labelKey: "x",
      promotable: true,
    } as never);
    registerPanel({ id: "history", component: () => null });

    expect(promotableIds()).toContain("history");
    expect(promotableIds()).not.toContain("orphan");
  });
});
