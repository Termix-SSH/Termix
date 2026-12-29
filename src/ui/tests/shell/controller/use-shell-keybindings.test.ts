import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, renderHook } from "@testing-library/react";

vi.mock("@/api/open-tabs-api", () => ({
  getUserPreferences: vi.fn(async () => ({})),
}));

import { useShellKeybindings } from "@/shell/controller/use-shell-keybindings";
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

const ctrlShiftE = () =>
  new KeyboardEvent("keydown", { code: "KeyE", ctrlKey: true, shiftKey: true });

describe("useShellKeybindings", () => {
  function setup(open: boolean) {
    const setOpen = vi.fn();
    const setActiveTabId = vi.fn();
    const recent = vi.fn(() => "terminal-1");
    renderHook(() =>
      useShellKeybindings({
        tabsState: {
          tabsRef: { current: [] },
          activeTabIdRef: { current: "dashboard" },
          setActiveTabId,
          closeActiveTabRef: { current: () => {} },
          tabHistory: { recent },
        },
        regions: regions(open, setOpen),
        palette: { setOpen: vi.fn() },
        splitActionsRef: { current: null },
        toggleFullscreen: () => {},
      } as never),
    );
    return { setOpen, setActiveTabId, recent };
  }

  it("Ctrl+Shift+E goes back to the tab that was in front before", () => {
    const { setOpen, setActiveTabId, recent } = setup(true);
    window.dispatchEvent(ctrlShiftE());
    expect(recent).toHaveBeenCalledWith("dashboard");
    expect(setActiveTabId).toHaveBeenCalledWith("terminal-1");
    expect(setOpen).not.toHaveBeenCalled();
  });

  it("Ctrl+Shift+E shows a hidden sidebar first", () => {
    const { setOpen, setActiveTabId } = setup(false);
    window.dispatchEvent(ctrlShiftE());
    expect(setOpen).toHaveBeenCalledWith(true);
    expect(setActiveTabId).not.toHaveBeenCalled();
  });

  describe("Ctrl+Shift+L", () => {
    afterEach(() => {
      resetCompanions();
      resetCompanionStates();
    });

    function setupSideList(type: string) {
      registerCompanionDef({ id: "history", component: () => null });
      renderHook(() =>
        useShellKeybindings({
          tabsState: {
            tabsRef: { current: [{ id: "t1", type, host: { id: 1 } }] },
            activeTabIdRef: { current: "t1" },
            setActiveTabId: vi.fn(),
            closeActiveTabRef: { current: () => {} },
            tabHistory: { recent: vi.fn() },
          },
          regions: regions(),
          palette: { setOpen: vi.fn() },
          splitActionsRef: { current: null },
          toggleFullscreen: () => {},
        } as never),
      );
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
      renderHook(() =>
        useShellKeybindings({
          tabsState: {
            tabsRef: { current: [] },
            activeTabIdRef: { current: "dashboard" },
            setActiveTabId: vi.fn(),
            closeActiveTabRef: { current: closeActiveTab },
          },
          regions: regions(),
          palette: { setOpen: vi.fn() },
          splitActionsRef: { current: null },
          toggleFullscreen: () => {},
        } as never),
      );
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
