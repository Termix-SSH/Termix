import { inlineSign } from "@/i18n/direction";
import { useCallback, useEffect, useRef, useState } from "react";
import type { EditingWidth } from "@/components/surface/surface-scope";
import { remScale } from "@/lib/rem";
import { beginLayoutDrag, endLayoutDrag } from "@/lib/layout-drag";
import { rightDockableIds } from "@/sidebar/rail-items";
import type { ShellRegions } from "./types";

import { TOKENS_BY_NAME } from "@/theme/tokens";
import { getLayout } from "../layout/use-layout";

export const DOCK_MIN_WIDTH = 160;
export const DOCK_MAX_WIDTH = 480;

export function clampWidth(width: number): number {
  return Math.max(DOCK_MIN_WIDTH, Math.min(DOCK_MAX_WIDTH, width));
}

/** A saved width, clamped, or the default when it is missing or garbled. */
function savedWidth(key: string): number {
  const value = Number.parseInt(localStorage.getItem(key) ?? "", 10);
  return Number.isFinite(value) ? clampWidth(value) : DOCK_DEFAULT_WIDTH;
}

/** A drag on a dock edge, one width update per frame. `sign` is -1 for the right dock. */
function startDockDrag(
  e: React.MouseEvent,
  startW: number,
  sign: 1 | -1,
  setWidth: (width: number) => void,
  setDragging: (dragging: boolean) => void,
  onDone: () => void,
): (commit?: boolean) => void {
  e.preventDefault();
  setDragging(true);
  beginLayoutDrag();
  const startX = e.clientX;
  const grow = sign * inlineSign();
  // Widths are kept in Normal-size pixels, so a drag is scaled back.
  const scale = remScale();
  let frame = 0;
  let clientX = startX;
  let active = true;
  function onMove(ev: MouseEvent) {
    clientX = ev.clientX;
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      setWidth(clampWidth(startW + (grow * (clientX - startX)) / scale));
    });
  }
  function stop(commit = true) {
    if (!active) return;
    active = false;
    cancelAnimationFrame(frame);
    window.removeEventListener("mousemove", onMove);
    window.removeEventListener("mouseup", onEnd);
    window.removeEventListener("blur", onEnd);
    endLayoutDrag();
    onDone();
    if (commit) {
      setWidth(clampWidth(startW + (grow * (clientX - startX)) / scale));
      setDragging(false);
    }
  }
  function onEnd() {
    stop(true);
  }
  window.addEventListener("mousemove", onMove);
  window.addEventListener("mouseup", onEnd);
  window.addEventListener("blur", onEnd);
  return stop;
}

/** The left sidebar and the right dock: what they show, open state and size. */
/** A dock's width after Reset width, in Normal-size pixels. */
export const DOCK_DEFAULT_WIDTH = Number(TOKENS_BY_NAME.get("sidebar")!.dark);

export function useRegions(isMobile: boolean): ShellRegions {
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [railView, setRailView] = useState<string>("hosts");
  const [sidebarWidth, setSidebarWidth] = useState(() =>
    savedWidth("termix_sidebarWidth"),
  );
  const [sidebarDragging, setSidebarDragging] = useState(false);
  // How far each panel wants the sidebar widened: what the panel says itself,
  // and what its open inline views say.
  const [panelEditing, setPanelEditing] = useState<
    Record<string, EditingWidth>
  >({});
  const [scopeEditing, setScopeEditing] = useState<
    Record<string, EditingWidth>
  >({});
  const editingSetters = useRef(
    new Map<string, (editing: EditingWidth) => void>(),
  );
  const panelEditingSetter = useCallback((view: string) => {
    const key = `panel:${view}`;
    if (!editingSetters.current.has(key))
      editingSetters.current.set(key, (editing) =>
        setPanelEditing((prev) =>
          prev[view] === editing ? prev : { ...prev, [view]: editing },
        ),
      );
    return editingSetters.current.get(key)!;
  }, []);
  const scopeEditingSetter = useCallback((view: string) => {
    const key = `scope:${view}`;
    if (!editingSetters.current.has(key))
      editingSetters.current.set(key, (editing) =>
        setScopeEditing((prev) =>
          prev[view] === editing ? prev : { ...prev, [view]: editing },
        ),
      );
    return editingSetters.current.get(key)!;
  }, []);

  // Right dock: a second panel column so reference panels like history can
  // stay visible while the left sidebar is used for something else.
  const [rightRailView, setRightRailView] = useState<string | null>(() => {
    const saved = localStorage.getItem("termix_rightRailView");
    return saved && rightDockableIds().includes(saved) ? saved : null;
  });
  const [rightSidebarWidth, setRightSidebarWidth] = useState(() =>
    savedWidth("termix_rightSidebarWidth"),
  );
  const [rightSidebarDragging, setRightSidebarDragging] = useState(false);
  // Remembers the last panel shown in the dock so the tab bar toggle can bring
  // it back instead of always falling back to the same default.
  const lastRightRailViewRef = useRef<string | null>(
    localStorage.getItem("termix_lastRightRailView"),
  );

  useEffect(() => {
    localStorage.setItem("termix_sidebarWidth", String(sidebarWidth));
  }, [sidebarWidth]);

  useEffect(() => {
    localStorage.setItem("termix_rightSidebarWidth", String(rightSidebarWidth));
  }, [rightSidebarWidth]);

  useEffect(() => {
    if (rightRailView) {
      localStorage.setItem("termix_rightRailView", rightRailView);
      lastRightRailViewRef.current = rightRailView;
      localStorage.setItem("termix_lastRightRailView", rightRailView);
    } else {
      localStorage.removeItem("termix_rightRailView");
    }
  }, [rightRailView]);

  const sidebarOpenBeforeMobile = useRef(sidebarOpen);
  useEffect(() => {
    if (isMobile) {
      sidebarOpenBeforeMobile.current = sidebarOpen;
      setSidebarOpen(false);
    } else {
      setSidebarOpen(sidebarOpenBeforeMobile.current);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a switch to or from mobile moves the sidebar
  }, [isMobile]);

  // The panel shown before the current one, for Ctrl+Shift+E.
  const previousRailViewRef = useRef<string | null>(null);
  const currentRailViewRef = useRef(railView);
  useEffect(() => {
    if (currentRailViewRef.current !== railView) {
      previousRailViewRef.current = currentRailViewRef.current;
      currentRailViewRef.current = railView;
    }
  }, [railView]);

  // Moving a panel to the right dock rather than copying it: two live copies of
  // the same panel would fight over the shared editing state.
  function openInRightDock(view: string) {
    setRightRailView(view);
    if (railView === view) setSidebarOpen(false);
  }

  // Tab bar toggle: reopens whatever was last in the dock, so it behaves like a
  // show/hide rather than losing the user's choice each time.
  function toggleRightDock() {
    if (rightRailView) {
      lastRightRailViewRef.current = rightRailView;
      setRightRailView(null);
      return;
    }
    const fallback = lastRightRailViewRef.current ?? rightDockableIds()[0];
    if (fallback) setRightRailView(fallback);
  }

  function railClick(view: string) {
    if (railView === view && sidebarOpen) {
      setSidebarOpen(false);
    } else {
      // A panel lives in one dock at a time, so the left dock reclaims it.
      if (rightRailView === view) setRightRailView(null);
      setRailView(view);
      setSidebarOpen(true);
    }
  }

  const dragCleanupRef = useRef<((commit?: boolean) => void) | null>(null);

  useEffect(() => {
    return () => {
      dragCleanupRef.current?.(false);
    };
  }, []);

  const startLeftResize = useCallback(
    (e: React.MouseEvent) => {
      dragCleanupRef.current?.(false);
      const cleanup = startDockDrag(
        e,
        sidebarWidth,
        getLayout().sidebarSide === "right" ? -1 : 1,
        setSidebarWidth,
        setSidebarDragging,
        () => {
          if (dragCleanupRef.current === cleanup) {
            dragCleanupRef.current = null;
          }
        },
      );
      dragCleanupRef.current = cleanup;
    },
    [sidebarWidth],
  );
  // Same drag, mirrored: the right dock grows as the pointer moves left.
  const startRightResize = useCallback(
    (e: React.MouseEvent) => {
      dragCleanupRef.current?.(false);
      const cleanup = startDockDrag(
        e,
        rightSidebarWidth,
        -1,
        setRightSidebarWidth,
        setRightSidebarDragging,
        () => {
          if (dragCleanupRef.current === cleanup) {
            dragCleanupRef.current = null;
          }
        },
      );
      dragCleanupRef.current = cleanup;
    },
    [rightSidebarWidth],
  );

  const leftEditing: EditingWidth = (() => {
    const values = [panelEditing[railView], scopeEditing[railView]];
    if (values.includes("wide")) return "wide";
    return values.some(Boolean);
  })();

  return {
    left: {
      view: railView,
      open: sidebarOpen,
      width: sidebarWidth,
      dragging: sidebarDragging,
      editing: leftEditing,
      setView: setRailView,
      setOpen: setSidebarOpen,
      setWidth: setSidebarWidth,
      startResize: startLeftResize,
      resetWidth: () => setSidebarWidth(DOCK_DEFAULT_WIDTH),
    },
    right: {
      view: rightRailView,
      open: rightRailView !== null,
      width: rightSidebarWidth,
      dragging: rightSidebarDragging,
      setView: setRightRailView,
      setWidth: setRightSidebarWidth,
      startResize: startRightResize,
      resetWidth: () => setRightSidebarWidth(DOCK_DEFAULT_WIDTH),
    },
    railClick,
    openInRightDock,
    toggleRightDock,
    previousView: () => previousRailViewRef.current,
    panelEditingSetter,
    scopeEditingSetter,
  };
}
