import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, renderHook } from "@testing-library/react";

vi.mock("@/api/open-tabs-api", () => ({
  getUserPreferences: vi.fn(async () => ({})),
}));

import { useShellKeybindings } from "@/shell/controller/use-shell-keybindings";
import {
  createTabsStore,
  initialTabs,
  dashboardTab,
  type TabsStore,
} from "@/shell/controller/tabs-state";
import type { Tab } from "@/types/ui-types";
import {
  getCompanionState,
  registerCompanionDef,
  resetCompanions,
  resetCompanionStates,
} from "@/registry/companion-registry";

afterEach(cleanup);

function regions(open = true, setOpen = vi.fn()) {
  return { left: { view: "hosts", open, setOpen } };
}

const splitActions = {
  navigate: () => false,
  zoomFocused: () => false,
  splitActive: vi.fn(),
};

/** Home plus these tabs, the last one in front. */
function storeWith(
  ...tabs: { id: string; type: string; host?: object }[]
): TabsStore {
  const store = createTabsStore(initialTabs(dashboardTab("Home")));
  for (const { id, type, host } of tabs) {
    store.dispatch({
      type: "open",
      tab: { id, instanceId: id, type, host, openedAt: 0 } as Tab,
      naming: { by: "title", title: id },
      now: 0,
    });
  }
  return store;
}

function mount(tabsState: Record<string, unknown>, dock = regions()): void {
  renderHook(() =>
    useShellKeybindings({
      tabsState: {
        store: storeWith(),
        setActiveTabId: vi.fn(),
        closeActiveTab: () => {},
        ...tabsState,
      },
      regions: dock,
      palette: { setOpen: vi.fn() },
      splitActions,
      toggleFullscreen: () => {},
    } as never),
  );
}

const ctrlShiftE = () =>
  new KeyboardEvent("keydown", { code: "KeyE", ctrlKey: true, shiftKey: true });

describe("useShellKeybindings", () => {
  function setup(open: boolean) {
    const setOpen = vi.fn();
    const setActiveTabId = vi.fn();
    const store = storeWith({ id: "terminal-1", type: "terminal" });
    store.dispatch({ type: "activate", id: "dashboard" });
    mount({ store, setActiveTabId }, regions(open, setOpen));
    return { setOpen, setActiveTabId };
  }

  it("Ctrl+Shift+E goes back to the tab that was in front before", () => {
    const { setOpen, setActiveTabId } = setup(true);
    window.dispatchEvent(ctrlShiftE());
    expect(setActiveTabId).toHaveBeenCalledWith("terminal-1");
    expect(setOpen).not.toHaveBeenCalled();
  });

  it("Ctrl+Shift+E shows a hidden sidebar first", () => {
    const { setOpen, setActiveTabId } = setup(false);
    window.dispatchEvent(ctrlShiftE());
    expect(setOpen).toHaveBeenCalledWith(true);
    expect(setActiveTabId).not.toHaveBeenCalled();
  });

  it("Ctrl+Shift+brackets go round the tabs", () => {
    const setActiveTabId = vi.fn();
    const store = storeWith(
      { id: "a", type: "files" },
      { id: "b", type: "files" },
    );
    mount({ store, setActiveTabId });
    const press = (code: string) =>
      window.dispatchEvent(
        new KeyboardEvent("keydown", { code, ctrlKey: true, shiftKey: true }),
      );
    press("BracketRight");
    expect(setActiveTabId).toHaveBeenLastCalledWith("dashboard");
    press("BracketLeft");
    expect(setActiveTabId).toHaveBeenLastCalledWith("a");
  });

  it("Alt+1 jumps to the first tab after home", () => {
    const setActiveTabId = vi.fn();
    const store = storeWith(
      { id: "a", type: "files" },
      { id: "b", type: "files" },
    );
    mount({ store, setActiveTabId });
    window.dispatchEvent(
      new KeyboardEvent("keydown", { key: "1", code: "Digit1", altKey: true }),
    );
    expect(setActiveTabId).toHaveBeenCalledWith("a");
  });

  describe("Ctrl+Shift+L", () => {
    afterEach(() => {
      resetCompanions();
      resetCompanionStates();
    });

    function setupSideList(type: string) {
      registerCompanionDef({ id: "history", component: () => null });
      mount({ store: storeWith({ id: "t1", type, host: { id: 1 } }) });
    }
    const ctrlShiftL = () =>
      new KeyboardEvent("keydown", {
        code: "KeyL",
        ctrlKey: true,
        shiftKey: true,
        cancelable: true,
      });

    it("opens and closes the side list of the active terminal", () => {
      setupSideList("terminal");
      const first = ctrlShiftL();
      window.dispatchEvent(first);
      expect(first.defaultPrevented).toBe(true);
      expect(getCompanionState("t1").openId).toBe("history");
      window.dispatchEvent(ctrlShiftL());
      expect(getCompanionState("t1").openId).toBeNull();
    });

    it("leaves the key alone outside a terminal", () => {
      setupSideList("files");
      const event = ctrlShiftL();
      window.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(false);
      expect(getCompanionState("t1").openId).toBeNull();
    });
  });

  describe("Ctrl+W in the desktop app", () => {
    function setupCloseTab(platform = "Win32") {
      (window as unknown as { IS_ELECTRON?: boolean }).IS_ELECTRON = true;
      vi.spyOn(navigator, "platform", "get").mockReturnValue(platform);
      const closeActiveTab = vi.fn();
      mount({ closeActiveTab });
      return closeActiveTab;
    }

    const ctrlW = () =>
      new KeyboardEvent("keydown", {
        key: "w",
        code: "KeyW",
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      });

    afterEach(() => {
      delete (window as unknown as { IS_ELECTRON?: boolean }).IS_ELECTRON;
      vi.restoreAllMocks();
    });

    it("closes the active tab", () => {
      const closeActiveTab = setupCloseTab();
      const event = ctrlW();
      document.body.dispatchEvent(event);
      expect(closeActiveTab).toHaveBeenCalledTimes(1);
      expect(event.defaultPrevented).toBe(true);
    });

    it("leaves it to what has focus when that used it, like a terminal", () => {
      const closeActiveTab = setupCloseTab();
      const terminal = document.createElement("textarea");
      document.body.appendChild(terminal);
      terminal.addEventListener("keydown", (event) => event.preventDefault());
      terminal.dispatchEvent(ctrlW());
      terminal.remove();
      expect(closeActiveTab).not.toHaveBeenCalled();
    });

    it("leaves macOS to its Cmd+W menu item", () => {
      const closeActiveTab = setupCloseTab("MacIntel");
      const event = ctrlW();
      document.body.dispatchEvent(event);
      expect(closeActiveTab).not.toHaveBeenCalled();
      expect(event.defaultPrevented).toBe(false);
    });
  });
});
