import { afterEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { useState } from "react";
import type { Tab } from "@/types/ui-types";

vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));

import { AllTabsMenu } from "@/shell/tab-bar/AllTabsMenu";
import { questionAsked } from "@/components/surface/surface-hooks";

afterEach(cleanup);

const start = [
  { id: "dashboard", type: "dashboard", label: "Dashboard" },
  { id: "a", type: "terminal", label: "web-a" },
  { id: "b", type: "terminal", label: "web-b" },
  { id: "c", type: "terminal", label: "web-c" },
] as Tab[];

const onClose = vi.fn();
const onSelect = vi.fn();

function Harness({ asks = false }: { asks?: boolean }) {
  const [tabs, setTabs] = useState(start);
  return (
    <AllTabsMenu
      tabs={tabs}
      activeTabId="a"
      bottom={false}
      onSetActiveTab={onSelect}
      onCloseTab={(id) => {
        onClose(id);
        if (asks) return questionAsked.emit();
        setTabs((list) => list.filter((tab) => tab.id !== id));
      }}
    />
  );
}

const trigger = () => screen.getByRole("button", { name: "nav.allTabs" });
const openList = () => fireEvent.keyDown(trigger(), { key: "Enter" });
const row = (name: string) =>
  screen.getByRole("menuitem", { name: new RegExp(name) });
const closeButton = (name: string) =>
  within(row(name)).getByRole("button", { name: "nav.close" });

describe("AllTabsMenu", () => {
  afterEach(() => vi.clearAllMocks());

  it("closes several tabs in a row without going to any", () => {
    render(<Harness />);
    openList();
    // What a mouse does: the item must see neither half of the press.
    for (const name of ["web-b", "web-c"]) {
      const button = closeButton(name);
      fireEvent.pointerDown(button);
      fireEvent.pointerUp(button);
      fireEvent.click(button);
    }
    expect(onClose.mock.calls).toEqual([["b"], ["c"]]);
    expect(onSelect).not.toHaveBeenCalled();
    expect(row("web-a")).toBeTruthy();
  });

  it("closes a row on middle click and on Delete, and stays open", () => {
    render(<Harness />);
    openList();
    fireEvent(
      row("web-b"),
      new MouseEvent("auxclick", { bubbles: true, button: 1 }),
    );
    row("web-c").focus();
    fireEvent.keyDown(row("web-c"), { key: "Delete" });
    expect(onClose.mock.calls).toEqual([["b"], ["c"]]);
    expect(document.activeElement).toBe(row("web-a"));
    expect(row("web-a").getAttribute("aria-keyshortcuts")).toBe("Delete");
  });

  it("never closes the dashboard, and goes away with the last tab", () => {
    render(<Harness />);
    openList();
    fireEvent.keyDown(row("nav.dashboard"), { key: "Delete" });
    expect(onClose).not.toHaveBeenCalled();
    for (const name of ["web-a", "web-b", "web-c"])
      fireEvent.click(closeButton(name));
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("gets out of the way of a question and takes the focus back", async () => {
    vi.useFakeTimers();
    render(<Harness asks />);
    openList();
    await act(async () => {
      fireEvent.click(closeButton("web-b"));
      await vi.runAllTimersAsync();
    });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(trigger());
    vi.useRealTimers();
  });

  it("goes to the tab of a row that is picked", () => {
    render(<Harness />);
    openList();
    fireEvent.click(row("web-b"));
    expect(onSelect).toHaveBeenCalledWith("b");
  });
});
