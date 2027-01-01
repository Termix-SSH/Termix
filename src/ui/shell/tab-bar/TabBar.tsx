import { inlineSign } from "@/i18n/direction";
import { Fragment, useRef, useEffect, useState } from "react";
import { IconButton } from "@/components/button";
import { moveBetweenTabs } from "@/components/tab-keys";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/dropdown-menu";
import {
  ChevronDownIcon,
  ChevronUpIcon,
  KebabHorizontalIcon,
  ScreenFullIcon,
  ScreenNormalIcon,
} from "@/components/icons";
import { tabIcon } from "@/shell/tabUtils";
import { isElectron } from "@/lib/electron";
import { cn } from "@/lib/utils";
import { kit } from "@/components/kit-looks";
import { type Tab } from "@/types/ui-types";
import { ComponentSlot } from "@/shell/ActionSlot";
import { useTabHandlesVersion } from "@/shell/tab-handles";
import {
  canJoinSplit,
  isSplitTab,
  type TabSplitAction,
} from "@/shell/split/split-tabs";
import { SplitLayoutMenu } from "@/shell/split/SplitLayoutMenu";
import {
  beginSplitDrag,
  endSplitDrag,
  isSplitDragging,
  moveSplitDrag,
} from "@/shell/split/split-drag";
import { useTranslation } from "@/app-api";
import { useLayout } from "../layout/use-layout";
import { TabBarActions } from "./TabBarActions";
import { tabTitleMaxPx, useTabTitleWidth } from "./tab-title-width";
import { GroupChip } from "./GroupChip";
import { AllTabsMenu } from "./AllTabsMenu";
import { TabItem, type TabItemActions } from "./TabItem";
import { tabNumber } from "./tab-number";
import { setGroupFolded, useFoldedGroups } from "../tab-groups";

/** Plugins add buttons to the right of the tab bar here, beside split view. */
const TAB_BAR_ACTIONS_SLOT = "tabbar.actions";
/** How far below the bar a dragged tab has to go before it drags into the view. */
const DRAG_OUT_DISTANCE = 16;

/** Whether a pointer left the bar toward the page, above or below it. */
function outOfBar(y: number, bar: DOMRect, bottom: boolean): boolean {
  return bottom
    ? y < bar.top - DRAG_OUT_DISTANCE
    : y > bar.bottom + DRAG_OUT_DISTANCE;
}

/**
 * The window tab bar, when Layout has it on. The tab in front has rounded
 * top corners, the page color and the accent along its top, and sits over
 * the one line under the bar. Every tab has its icon and its close button
 * at the same place at its end.
 */
export function TabBar({
  tabs,
  activeTabId,
  activeSplitFull,
  onSetActiveTab,
  onCloseTab,
  onRefreshTab,
  onReorderTabs,
  onSplitAction,
  onRenameTab,
  isAppFullscreen,
  onToggleAppFullscreen,
  showTabNumbers,
  targetTab,
  bottom = false,
}: {
  /** The bar sits under the page: tabs hang down, the line goes on top. */
  bottom?: boolean;
  tabs: Tab[];
  activeTabId: string;
  /** The active tab is a split with no room for another pane. */
  activeSplitFull: boolean;
  onSetActiveTab: (id: string) => void;
  onCloseTab: (id: string) => unknown;
  onRefreshTab: (id: string) => void;
  onReorderTabs: (tabs: Tab[]) => void;
  onSplitAction: (action: TabSplitAction) => void;
  onRenameTab?: (tabId: string, newLabel: string) => void;
  isAppFullscreen: boolean;
  onToggleAppFullscreen: () => void;
  showTabNumbers?: boolean;
  /** The terminal the user worked in last, handed to tab bar buttons. */
  targetTab?: Tab;
}) {
  const { t } = useTranslation();
  const layout = useLayout();
  // Re-renders when a tab's handle attaches, for buttons whose when reads it.
  const handles = useTabHandlesVersion();
  const folded = useFoldedGroups();
  const [open, setOpen] = useState(true);
  const [dragTabId, setDragTabId] = useState<string | null>(null);
  const [dragTargetIndex, setDragTargetIndex] = useState<number | null>(null);
  const [dragPos, setDragPos] = useState<{ x: number; y: number } | null>(null);
  const [draggingOut, setDraggingOut] = useState(false);
  const titleMaxPx = tabTitleMaxPx(useTabTitleWidth());

  const tabBarRef = useRef<HTMLDivElement>(null);
  const tabEls = useRef<Map<string, HTMLDivElement>>(new Map());
  const dragData = useRef<{
    id: string;
    startX: number;
    startY: number;
    offsetX: number;
    width: number;
    barTop: number;
    barHeight: number;
    x: number;
    y: number;
  } | null>(null);
  const activeIsSplit = isSplitTab(tabs.find((tab) => tab.id === activeTabId));

  const dragTargetRef = useRef<number | null>(null);
  const didDrag = useRef(false);

  // The tab in front is kept in view, however it was picked. A closed tab
  // that had focus hands it to the one now in front, not to the page.
  const focusInBar = useRef(false);
  useEffect(() => {
    const el = tabEls.current.get(activeTabId);
    el?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    if (focusInBar.current && document.activeElement === document.body) {
      el?.querySelector<HTMLElement>("[role=tab]")?.focus();
    }
  }, [activeTabId, tabs.length]);
  // A tab that got wider, like by a mark, or a smaller window must not push
  // the front one out.
  useEffect(() => {
    if (typeof ResizeObserver === "undefined") return;
    const watch = new ResizeObserver(() =>
      tabEls.current
        .get(activeTabId)
        ?.scrollIntoView?.({ block: "nearest", inline: "nearest" }),
    );
    for (const el of tabEls.current.values()) watch.observe(el);
    return () => watch.disconnect();
  }, [activeTabId, tabs.length]);
  useEffect(() => {
    const el = tabBarRef.current;
    if (!el) return;
    const handleWheel = (e: WheelEvent) => {
      if (e.deltaY !== 0) {
        e.preventDefault();
        // In right to left the far end is at a negative scroll.
        el.scrollLeft += e.deltaY * inlineSign();
      }
    };
    el.addEventListener("wheel", handleWheel, { passive: false });
    return () => el.removeEventListener("wheel", handleWheel);
  }, []);

  useEffect(() => {
    if (!dragTabId) return;

    function onPointerMove(e: PointerEvent) {
      if (!dragData.current || !tabBarRef.current) return;
      const d = dragData.current;
      // By id: tabs can open or close while one is dragged.
      const from = tabs.findIndex((t) => t.id === d.id);
      if (from === -1) return endDrag(false);
      if (Math.abs(e.clientX - d.startX) > 5) didDrag.current = true;

      const barRect = tabBarRef.current.getBoundingClientRect();

      // Dragged out of the bar: the tab heads for the view to be split.
      const dragged = tabs[from];
      if (canJoinSplit(dragged) && outOfBar(e.clientY, barRect, bottom)) {
        didDrag.current = true;
        if (isSplitDragging()) moveSplitDrag(e.clientX, e.clientY);
        else
          beginSplitDrag(
            {
              kind: "tab",
              tabId: d.id,
              label: dragged!.customLabel || dragged!.label,
            },
            e.clientX,
            e.clientY,
          );
        setDraggingOut(true);
        dragTargetRef.current = from;
        setDragTargetIndex(from);
        return;
      }
      if (isSplitDragging()) {
        endSplitDrag(false);
        setDraggingOut(false);
      }

      const x = Math.max(
        barRect.left + 2,
        Math.min(barRect.right - d.width - 6, e.clientX - d.offsetX),
      );
      const y = d.barTop;
      setDragPos({ x, y });

      const centerX = e.clientX - d.offsetX + d.width / 2;
      let newTarget = from;
      tabEls.current.forEach((el, id) => {
        if (id === d.id) return;
        const rect = el.getBoundingClientRect();
        const mid = rect.left + rect.width / 2;
        const idx = tabs.findIndex((t) => t.id === id);
        // Past the middle, in the direction the tabs run.
        const past = (centerX - mid) * inlineSign();
        if (idx < from && past < 0) newTarget = Math.min(newTarget, idx);
        if (idx > from && past > 0) newTarget = Math.max(newTarget, idx);
      });

      if (tabs[0].type === "dashboard") newTarget = Math.max(1, newTarget);
      dragTargetRef.current = newTarget;
      setDragTargetIndex(newTarget);
    }

    function endDrag(commit: boolean) {
      if (!dragData.current) return;
      const { id } = dragData.current;
      const from = tabs.findIndex((t) => t.id === id);
      const to = dragTargetRef.current ?? from;
      const droppedOut = isSplitDragging();
      if (droppedOut) endSplitDrag(commit);
      setDraggingOut(false);
      if (commit && !droppedOut && from > 0 && to !== from) {
        const next = [...tabs];
        next.splice(to, 0, ...next.splice(from, 1));
        onReorderTabs(next);
      }
      dragData.current = null;
      dragTargetRef.current = null;
      setDragTabId(null);
      setDragTargetIndex(null);
      setDragPos(null);
      setTimeout(() => {
        didDrag.current = false;
      }, 0);
    }

    function onPointerUp() {
      endDrag(true);
    }

    // The browser can abort a pointer gesture without ever firing pointerup
    // (OS/browser cancels it, focus leaves the window, capture is lost some
    // other way). Without this, dragTabId stays stuck non-null forever and
    // every tab keeps rendering with a stale translateX from the aborted
    // drag, which can visually butt two tabs together with no seam between
    // them until something else forces a re-render.
    function onPointerCancel() {
      endDrag(false);
    }

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerCancel);
    window.addEventListener("lostpointercapture", onPointerCancel);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerCancel);
      window.removeEventListener("lostpointercapture", onPointerCancel);
    };
  }, [dragTabId, tabs, onReorderTabs, bottom]);

  // The tabs get one set of functions that read the latest props, so a
  // change to one tab redraws only that tab.
  const latest = useRef({
    tabs,
    onSetActiveTab,
    onCloseTab,
    onRefreshTab,
    onRenameTab,
    dragTabId,
  });
  latest.current = {
    tabs,
    onSetActiveTab,
    onCloseTab,
    onRefreshTab,
    onRenameTab,
    dragTabId,
  };
  const [actions] = useState<TabItemActions>(() => ({
    activate: (id) => {
      if (!latest.current.dragTabId && !didDrag.current)
        latest.current.onSetActiveTab(id);
    },
    close: (id) => latest.current.onCloseTab(id),
    refresh: (id) => latest.current.onRefreshTab(id),
    rename: (id, label) => latest.current.onRenameTab?.(id, label),
    setEl: (id, el) => {
      if (el) tabEls.current.set(id, el);
      else tabEls.current.delete(id);
    },
    dragStart: (e, id) => {
      // Cancelling a touch press would stop the long press that opens the
      // tab's menu.
      if (e.pointerType === "mouse") e.preventDefault();
      const el = tabEls.current.get(id);
      if (!el || !tabBarRef.current) return;
      const rect = el.getBoundingClientRect();
      const barRect = tabBarRef.current.getBoundingClientRect();
      dragData.current = {
        id,
        startX: e.clientX,
        startY: e.clientY,
        offsetX: e.clientX - rect.left,
        width: rect.width,
        barTop: barRect.top,
        barHeight: barRect.height,
        x: rect.left,
        y: barRect.top,
      };
      setDragTabId(id);
      setDragTargetIndex(latest.current.tabs.findIndex((t) => t.id === id));
      setDragPos({ x: rect.left, y: barRect.top });
      e.currentTarget.setPointerCapture(e.pointerId);
    },
  }));

  const dragIdx = tabs.findIndex((t) => t.id === dragTabId);
  const target = dragTargetIndex ?? dragIdx;
  /** How far a tab moves aside for the one being dragged. */
  // Undefined while a tab stays put, so a click that has not dragged yet
  // redraws none of them.
  const shiftOf = (index: number) => {
    if (!dragTabId || target === dragIdx || index === dragIdx) return;
    const width = tabEls.current.get(dragTabId)?.offsetWidth ?? 0;
    if (index > dragIdx && index <= target) return -width * inlineSign();
    if (index < dragIdx && index >= target) return width * inlineSign();
  };

  return (
    <div className="flex min-w-0 shrink-0 flex-col">
      <div
        className={cn(
          "flex min-w-0 items-stretch",
          kit.frame,
          open
            ? cn("h-touch", bottom ? kit.lineTop : kit.lineBottom)
            : "h-0 overflow-hidden",
        )}
      >
        <div
          ref={tabBarRef}
          role="tablist"
          onKeyDown={moveBetweenTabs}
          onFocus={() => (focusInBar.current = true)}
          onBlur={(event) => {
            const to = event.relatedTarget;
            // No target means the tab itself went away. A tab's menu is
            // still part of the bar.
            if (to && !event.currentTarget.contains(to))
              focusInBar.current = !!to.closest("[role=menu]");
          }}
          aria-label={t("nav.allTabs")}
          className={cn(
            "@container relative flex min-w-0 flex-1 items-stretch gap-1 overflow-x-auto px-1 scrollbar-none",
            bottom ? "overlap-t" : "overlap-b",
          )}
        >
          {tabs.map((tab, index) => {
            const active = tab.id === activeTabId;
            const group = tab.group;
            const members = group ? tabs.filter((t) => t.group === group) : [];
            const folds = !!group && folded.has(group);
            return (
              <Fragment key={tab.id}>
                {members[0] === tab && (
                  <GroupChip
                    name={group!}
                    count={members.length}
                    folded={folds}
                    onToggle={() => setGroupFolded(group!, !folds)}
                  />
                )}
                {/* A folded group still shows the tab in front. */}
                {(!folds || active) && (
                  <TabItem
                    tab={tab}
                    number={
                      showTabNumbers && tab.type !== "dashboard"
                        ? tabNumber(tabs, index)
                        : undefined
                    }
                    active={active}
                    bottom={bottom}
                    shift={shiftOf(index)}
                    dragging={dragTabId === tab.id}
                    canRename={!!onRenameTab}
                    closeButton={layout.tabCloseButton}
                    refreshButton={layout.tabRefreshButton}
                    titleMaxPx={titleMaxPx}
                    handles={handles}
                    actions={actions}
                  />
                )}
                {members.at(-1) === tab && (
                  <span
                    aria-hidden
                    className={cn("my-2 shrink-0 self-stretch", kit.lineEnd)}
                  />
                )}
              </Fragment>
            );
          })}

          {dragTabId &&
            dragPos &&
            !draggingOut &&
            (() => {
              const tab = tabs.find((t) => t.id === dragTabId);
              if (!tab) return null;
              const el = tabEls.current.get(dragTabId);
              return (
                <div
                  aria-hidden
                  style={{
                    position: "fixed",
                    left: dragPos.x,
                    top: dragPos.y,
                    width: el?.offsetWidth,
                    height: el?.offsetHeight,
                    pointerEvents: "none",
                    zIndex: 9999,
                  }}
                  className={cn(
                    "flex items-center gap-2 px-3 text-normal text-fg [&>svg]:size-icon",
                    bottom
                      ? "mb-1 rounded-b-control"
                      : "mt-1 rounded-t-control",
                    kit.content,
                    kit.floatShadow,
                  )}
                >
                  {tabIcon(tab.type)}
                  {tab.type !== "dashboard" && (
                    <span
                      className="min-w-0 truncate"
                      style={titleMaxPx ? { maxWidth: titleMaxPx } : undefined}
                    >
                      {tab.label}
                    </span>
                  )}
                </div>
              );
            })()}
        </div>

        <div
          className={cn(
            "flex shrink-0 items-center gap-1 px-1",
            !open && "invisible",
          )}
        >
          <AllTabsMenu
            tabs={tabs}
            activeTabId={activeTabId}
            bottom={bottom}
            showTabNumbers={showTabNumbers}
            onSetActiveTab={onSetActiveTab}
            onCloseTab={onCloseTab}
          />
          <TabBarActions>
            <ComponentSlot
              slotId={TAB_BAR_ACTIONS_SLOT}
              props={{ targetTab }}
            />
          </TabBarActions>
          <SplitLayoutMenu
            activeIsSplit={activeIsSplit}
            canAddPane={!activeSplitFull}
            onSplit={(edge) => onSplitAction({ kind: "splitActive", edge })}
            onPreset={(presetId) => onSplitAction({ kind: "preset", presetId })}
          />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <IconButton label={t("nav.viewMenu")}>
                <KebabHorizontalIcon />
              </IconButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-menu">
              {!isElectron() && (
                <DropdownMenuItem onSelect={onToggleAppFullscreen}>
                  {isAppFullscreen ? <ScreenNormalIcon /> : <ScreenFullIcon />}
                  {isAppFullscreen
                    ? t("nav.exitFullscreen")
                    : t("nav.enterFullscreen")}
                </DropdownMenuItem>
              )}
              <DropdownMenuItem onSelect={() => setOpen((o) => !o)}>
                {bottom ? <ChevronDownIcon /> : <ChevronUpIcon />}
                {t("nav.hideTabBar")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
      {!open && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          title={t("nav.showTabBar")}
          aria-label={t("nav.showTabBar")}
          className={cn(
            "flex h-6 w-full shrink-0 items-center justify-center text-fg-dim hover:text-fg [&_svg]:size-icon",
            kit.frame,
            bottom ? kit.lineTop : kit.lineBottom,
            kit.hover,
          )}
        >
          {bottom ? <ChevronUpIcon /> : <ChevronDownIcon />}
        </button>
      )}
    </div>
  );
}
