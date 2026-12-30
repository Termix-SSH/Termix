import { useEffect, useRef, useState, type MutableRefObject } from "react";
import {
  createCommandPaletteShortcutMatcher,
  isCloseTabKey,
  isShiftKey,
} from "@/lib/app-keyboard-shortcuts";
import { isElectron } from "@/lib/electron";
import { lockApp } from "@/lib/app-lock";

import {
  parseCustomKeybindings,
  getUserPreferences,
} from "@/api/open-tabs-api";
import {
  eventMatchesCombo,
  findMatchingKeybinding,
} from "@/lib/keybinding-match";
import type {
  CustomKeybinding,
  KeybindingActionType,
} from "@/types/keybindings";
import {
  GLOBAL_KEYBINDING_EVENT,
  getKeybindingAction,
  listKeybindingDefaults,
  SHELL_KEYBINDING_ACTION_IDS,
  runKeybindingAction,
} from "@/registry/keybinding-registry";
import { setCustomShortcuts } from "@/shell/shortcut-keys";
import { globalShortcutHandler } from "@/lib/global-shortcut-handler";
import { toggleCompanion } from "@/registry/companion-registry";
import { getPaneNavDirection } from "@/lib/pane-nav-hotkey";
import { getTabJumpDigit, isMacPlatform } from "@/lib/tab-jump-hotkey";
import type { TabsState } from "./use-tabs";
import type { SplitActions } from "./split-actions";
import { recentTab, topLevelTabs, workingTabId } from "./tabs-state";
import type { ShellPalette, ShellRegions } from "./types";

type Tabs = Pick<TabsState, "store" | "setActiveTabId">;

/** The next or previous tab in the bar, going round at the ends. */
function stepTab({ store, setActiveTabId }: Tabs, offset: 1 | -1): void {
  const { tabs, activeId } = store.get();
  const open = topLevelTabs(tabs);
  if (open.length < 2) return;
  const index = open.findIndex((tab) => tab.id === activeId);
  setActiveTabId(open[(index + offset + open.length) % open.length].id);
}

/** Ctrl+Shift+L opens or closes the side list of the active terminal. */
function toggleSideList({ store }: Tabs, event: KeyboardEvent): void {
  const { tabs, activeId } = store.get();
  const tab = tabs.find((item) => item.id === activeId);
  if (tab?.type !== "terminal" && tab?.type !== "local-terminal") return;
  event.preventDefault();
  toggleCompanion(tab);
}

/**
 * The Ctrl+Shift shortcuts: fullscreen, side list, splitting (backslash and
 * minus), pane zoom (Enter) and tab cycling (brackets). True when taken.
 */
function runCtrlShiftHotkey(
  e: KeyboardEvent,
  tabs: Tabs,
  splits: SplitActions,
  toggleFullscreen: MutableRefObject<() => void>,
): boolean {
  if (!e.ctrlKey || !e.shiftKey || e.altKey || e.metaKey) return false;
  switch (e.code) {
    case "KeyF":
      e.preventDefault();
      toggleFullscreen.current();
      return true;
    case "KeyL":
      toggleSideList(tabs, e);
      return true;
    case "Backslash":
    case "Minus":
      e.preventDefault();
      splits.splitActive(e.code === "Backslash" ? "right" : "bottom");
      return true;
    case "Enter":
      if (!splits.zoomFocused()) return false;
      e.preventDefault();
      return true;
    case "BracketRight":
    case "BracketLeft":
      e.preventDefault();
      stepTab(tabs, e.code === "BracketRight" ? 1 : -1);
      return true;
    default:
      return false;
  }
}

/**
 * Cmd+1..9 on macOS, Alt+1..9 elsewhere: jump directly to the tab at that
 * position. The home tab has its own button, so the count starts after it.
 */
function jumpToTab(e: KeyboardEvent, { store, setActiveTabId }: Tabs): void {
  const digit = getTabJumpDigit(e);
  if (digit === null) return;
  const tab = topLevelTabs(store.get().tabs).filter(
    (t) => t.type !== "dashboard",
  )[digit - 1];
  if (!tab) return;
  e.preventDefault();
  setActiveTabId(tab.id);
}

/** Every shell-wide shortcut: custom bindings, palette, panes and tabs. */
export function useShellKeybindings({
  tabsState,
  regions,
  palette,
  splitActions,
  toggleFullscreen,
}: {
  tabsState: TabsState;
  regions: ShellRegions;
  palette: ShellPalette;
  splitActions: SplitActions;
  toggleFullscreen: () => void;
}) {
  const { store, setActiveTabId, closeActiveTab } = tabsState;
  const globalKeybindingsRef = useRef<CustomKeybinding[]>([]);
  const toggleFullscreenRef = useRef(toggleFullscreen);
  toggleFullscreenRef.current = toggleFullscreen;

  useEffect(() => {
    let cancelled = false;
    const load = () => {
      getUserPreferences()
        .then((prefs) => {
          if (cancelled) return;
          globalKeybindingsRef.current = parseCustomKeybindings(
            prefs.customKeybindings,
          );
          setCustomShortcuts(globalKeybindingsRef.current);
        })
        .catch(() => {});
    };
    load();
    window.addEventListener("customKeybindingsChanged", load);
    return () => {
      cancelled = true;
      window.removeEventListener("customKeybindingsChanged", load);
    };
  }, []);

  useEffect(() => {
    const runAction = (type: KeybindingActionType) => {
      if (type === "openCommandPalette") {
        palette.setOpen(true);
        return;
      }
      if (type === "reconnectSession") {
        const tabId = workingTabId(store.get());
        if (tabId) tabsState.handleFor(tabId)?.reconnect?.();
        return;
      }
      if (type === "lockApp") {
        lockApp();
        return;
      }
      if (type === "reopenClosedTab") {
        tabsState.reopenClosed();
        return;
      }
      if (type === "toggleSidebar") {
        regions.left.setOpen((open) => !open);
        return;
      }
      stepTab(tabsState, type === "nextTab" ? 1 : -1);
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        event.target instanceof Element &&
        event.target.closest("[data-keybinding-recorder]")
      )
        return;
      // Only actions that run anywhere; a terminal's own are its to handle.
      const customBindings = globalKeybindingsRef.current;
      const binding = findMatchingKeybinding(
        event,
        customBindings.filter(
          (entry) =>
            entry.enabled &&
            getKeybindingAction(entry.action.type)?.scope === "global",
        ),
      );
      if (binding) {
        event.preventDefault();
        event.stopPropagation();
        runKeybindingAction(binding.action);
        return;
      }

      // Plugins run their own defaults, so only the shell's are handled here.
      const defaultBinding = listKeybindingDefaults().find(
        (entry) =>
          SHELL_KEYBINDING_ACTION_IDS.includes(entry.id) &&
          !customBindings.some(
            (custom) => custom.overridesDefaultId === entry.id,
          ) &&
          eventMatchesCombo(event, entry.combo),
      );
      if (!defaultBinding || !getKeybindingAction(defaultBinding.id)) return;
      event.preventDefault();
      event.stopPropagation();
      runKeybindingAction({ type: defaultBinding.id });
    };
    const handleAction = (event: Event) =>
      runAction(
        (event as CustomEvent<{ type: KeybindingActionType }>).detail.type,
      );

    window.addEventListener("keydown", handleKeyDown, true);
    window.addEventListener(GLOBAL_KEYBINDING_EVENT, handleAction);
    return () => {
      window.removeEventListener("keydown", handleKeyDown, true);
      window.removeEventListener(GLOBAL_KEYBINDING_EVENT, handleAction);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- listeners are added once and read only refs and state setters
  }, []);

  // Desktop app on Windows and Linux: Ctrl+W closes the tab unless what has
  // focus used it, like a terminal for nano or deleting a word. A plugin view
  // sends up the keys it left alone, so they land here too.
  useEffect(() => {
    if (!isElectron() || isMacPlatform()) return;
    const handle = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !isCloseTabKey(event)) return;
      event.preventDefault();
      closeActiveTab();
    };
    window.addEventListener("keydown", handle);
    return () => window.removeEventListener("keydown", handle);
  }, [closeActiveTab]);

  const [commandPaletteShortcutEnabled, setCommandPaletteShortcutEnabled] =
    useState<boolean>(() => {
      const v = localStorage.getItem("commandPaletteShortcutEnabled");
      return v !== null ? v === "true" : true;
    });

  // Double-shift or Ctrl+K opens the command palette. Double-shift alone was
  // hard to discover.
  useEffect(() => {
    if (!commandPaletteShortcutEnabled) return;
    const shortcut = createCommandPaletteShortcutMatcher();
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!shortcut.matches(e)) return;
      if (!isShiftKey(e)) e.preventDefault();
      palette.setOpen((prev) => !prev);
    };
    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("blur", shortcut.reset);
    window.addEventListener("compositionstart", shortcut.reset);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("blur", shortcut.reset);
      window.removeEventListener("compositionstart", shortcut.reset);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- palette.setOpen is a state setter
  }, [commandPaletteShortcutEnabled]);

  // Ctrl+Shift+E shows a hidden sidebar, or goes back to the page or host
  // that was in front before this one.
  const regionsRef = useRef(regions);
  regionsRef.current = regions;
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!e.ctrlKey || !e.shiftKey || e.altKey || e.code !== "KeyE") return;
      e.preventDefault();
      const current = regionsRef.current;
      if (!current.left.open) {
        current.left.setOpen(true);
        return;
      }
      const previous = recentTab(store.get(), store.get().activeId);
      if (previous) setActiveTabId(previous);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- listeners are added once and read only refs and state setters
  }, []);

  // Split-screen and tab navigation hotkeys
  // Also registered in globalShortcutHandler so xterm can invoke directly
  // without going through synthetic DOM events (which are unreliable).
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (runCtrlShiftHotkey(e, tabsState, splitActions, toggleFullscreenRef)) {
        return;
      }
      // Alt+Arrow (Cmd+Option+Arrow on macOS) moves between panes of the
      // active split.
      const paneDirection = getPaneNavDirection(e);
      if (paneDirection && splitActions.navigate(paneDirection)) {
        e.preventDefault();
        return;
      }
      jumpToTab(e, tabsState);
    };

    globalShortcutHandler.current = handleKeyDown;
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      globalShortcutHandler.current = null;
      window.removeEventListener("keydown", handleKeyDown);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the tab functions are stable, a new object each render would re-add the listener
  }, [splitActions]);

  useEffect(() => {
    const handler = () => {
      const v = localStorage.getItem("commandPaletteShortcutEnabled");
      setCommandPaletteShortcutEnabled(v !== null ? v === "true" : true);
    };
    window.addEventListener("commandPaletteShortcutEnabledChanged", handler);
    return () =>
      window.removeEventListener(
        "commandPaletteShortcutEnabledChanged",
        handler,
      );
  }, []);
}
