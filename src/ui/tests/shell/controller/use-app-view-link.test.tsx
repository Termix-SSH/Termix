import { afterEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import {
  holdAppViewLink,
  resetAppViewLink,
  useAppViewLink,
} from "@/shell/controller/use-app-view-link";
import { registerTabType, resetTabTypes } from "@/registry/tab-registry";

const Empty = () => null;

afterEach(() => {
  resetAppViewLink();
  resetTabTypes();
});

function setup(initial: { tabsReady: boolean; pluginsSettled: boolean }) {
  const openTab = vi.fn();
  const hook = renderHook((props) => useAppViewLink({ ...props, openTab }), {
    initialProps: initial,
  });
  return { openTab, rerender: hook.rerender };
}

describe("useAppViewLink", () => {
  it("opens the link's tab with the link as data once the tabs are back", () => {
    registerTabType({ id: "runbooks", component: Empty, singleton: true });
    holdAppViewLink("runbooks", "runbook", { id: "12" });
    const { openTab, rerender } = setup({
      tabsReady: false,
      pluginsSettled: true,
    });
    expect(openTab).not.toHaveBeenCalled();

    rerender({ tabsReady: true, pluginsSettled: true });
    expect(openTab).toHaveBeenCalledWith(null, "runbooks", {
      data: { viewLink: { view: "runbook", params: { id: "12" } } },
    });

    rerender({ tabsReady: true, pluginsSettled: false });
    expect(openTab).toHaveBeenCalledTimes(1);
  });

  it("waits for a tab a plugin registers late", () => {
    holdAppViewLink("runbooks", "runbook", {});
    const { openTab } = setup({ tabsReady: true, pluginsSettled: false });
    expect(openTab).not.toHaveBeenCalled();

    act(() => {
      registerTabType({ id: "runbooks", component: Empty });
    });
    expect(openTab).toHaveBeenCalledTimes(1);
  });

  it("drops the link when plugins settle without its tab", () => {
    holdAppViewLink("runbooks", "runbook", {});
    const { openTab } = setup({ tabsReady: true, pluginsSettled: true });

    act(() => {
      registerTabType({ id: "runbooks", component: Empty });
    });
    expect(openTab).not.toHaveBeenCalled();
  });

  it("does nothing without a link", () => {
    registerTabType({ id: "runbooks", component: Empty });
    const { openTab } = setup({ tabsReady: true, pluginsSettled: true });
    expect(openTab).not.toHaveBeenCalled();
  });
});
