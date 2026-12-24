import { inlineSign } from "@/i18n/direction";
import { Fragment, useRef, useEffect, useState, type ReactNode } from "react";
import { IconButton } from "@/components/button";
import { ColorMark } from "@/components/color-mark";
import { useHostColor } from "@/sidebar/host-colors";
import { BarTab, RowEndButton } from "@/components/frame-kit";
import { moveBetweenTabs } from "@/components/tab-keys";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger,
} from "@/components/context-menu";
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
  SidebarCollapseIcon,
  SyncIcon,
  XIcon,
} from "@/components/icons";
import { tabIcon } from "@/shell/tabUtils";
import { isSessionTabType } from "@/shell/tab-registry";
import { isElectron } from "@/lib/electron";
import { cn } from "@/lib/utils";
import { kit } from "@/components/kit-looks";
import { fieldClass } from "@/components/control-styles";
import { type Tab } from "@/types/ui-types";
import { ActionSlot, ComponentSlot } from "@/shell/ActionSlot";
import { useTabHandlesVersion } from "@/shell/tab-handles";
import {
  canJoinSplit,
  isSplitTab,
  type TabSplitAction,
} from "@/shell/split/split-tabs";
import { SplitLayoutMenu } from "@/shell/split/SplitLayoutMenu";
import { TabMenuItems } from "@/shell/frame/TabMenu";
import {
  beginSplitDrag,
  endSplitDrag,
  isSplitDragging,
  moveSplitDrag,
} from "@/shell/split/split-drag";
import { useTranslation } from "@/app-api";
import { PluginIcon } from "../plugin-icon";
import { TabBarActions } from "./TabBarActions";
import { tabTitleMaxPx, useTabTitleWidth } from "./tab-title-width";
import { GroupChip } from "./GroupChip";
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

/** The tab's number for the Alt+number keys, when numbers are on. */
function tabNumber(tabs: Tab[], index: number): number {
  return tabs.slice(0, index).filter((t) => t.type !== "dashboard").length + 1;
}

function TabColorMark({ hostId }: { hostId?: string }) {
  return <ColorMark color={useHostColor(hostId)} />;
}

/** A tab's right click menu: the same one the host tool row offers. */
function WithMenu({
  tab,
  onRename,
  children,
}: {
  tab: Tab;
  onRename?: () => void;
  children: ReactNode;
}) {
  if (tab.type === "dashboard") return <>{children}</>;
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ContextMenuContent>
        <TabMenuItems tab={tab} menu="context" onRename={onRename} />
      </ContextMenuContent>
    </ContextMenu>
  );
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
  rightDockOpen,
  onToggleRightDock,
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
  onCloseTab: (id: string) => void;
  onRefreshTab: (id: string) => void;
  onReorderTabs: (tabs: Tab[]) => void;
  onSplitAction: (action: TabSplitAction) => void;
  onRenameTab?: (tabId: string, newLabel: string) => void;
  isAppFullscreen: boolean;
  onToggleAppFullscreen: () => void;
  rightDockOpen?: boolean;
  onToggleRightDock?: () => void;
  showTabNumbers?: boolean;
  /** The terminal the user worked in last, handed to tab bar buttons. */
  targetTab?: Tab;
}) {
  const { t } = useTranslation();
  // Re-renders when a tab's handle attaches, for buttons whose when reads it.
  useTabHandlesVersion();
  const folded = useFoldedGroups();
  const [open, setOpen] = useState(true);
  const [dragTabId, setDragTabId] = useState<string | null>(null);
  const [dragTargetIndex, setDragTargetIndex] = useState<number | null>(null);
  const [dragPos, setDragPos] = useState<{ x: number; y: number } | null>(null);
  const [draggingOut, setDraggingOut] = useState(false);
  const [renamingTabId, setRenamingTabId] = useState<string | null>(null);
  const titleMaxPx = tabTitleMaxPx(useTabTitleWidth());
  const titleStyle = titleMaxPx ? { maxWidth: titleMaxPx } : undefined;
  const [renameValue, setRenameValue] = useState("");
  const renameInputRef = useRef<HTMLInputElement>(null);

  const tabBarRef = useRef<HTMLDivElement>(null);
  const tabEls = useRef<Map<string, HTMLDivElement>>(new Map());
  const dragData = useRef<{
    id: string;
    index: number;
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
      if (Math.abs(e.clientX - d.startX) > 5) didDrag.current = true;

      const barRect = tabBarRef.current.getBoundingClientRect();

      // Dragged out of the bar: the tab heads for the view to be split.
      const dragged = tabs.find((t) => t.id === d.id);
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
        dragTargetRef.current = d.index;
        setDragTargetIndex(d.index);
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
      let newTarget = d.index;
      tabEls.current.forEach((el, id) => {
        if (id === d.id) return;
        const rect = el.getBoundingClientRect();
        const mid = rect.left + rect.width / 2;
        const idx = tabs.findIndex((t) => t.id === id);
        // Past the middle, in the direction the tabs run.
        const past = (centerX - mid) * inlineSign();
        if (idx < d.index && past < 0) newTarget = Math.min(newTarget, idx);
        if (idx > d.index && past > 0) newTarget = Math.max(newTarget, idx);
      });

      if (tabs[0].type === "dashboard") newTarget = Math.max(1, newTarget);
      dragTargetRef.current = newTarget;
      setDragTargetIndex(newTarget);
    }

    function endDrag(commit: boolean) {
      if (!dragData.current) return;
      const { id, index } = dragData.current;
      const to = dragTargetRef.current ?? index;
      const droppedOut = isSplitDragging();
      if (droppedOut) endSplitDrag(commit);
      setDraggingOut(false);
      if (commit && !droppedOut && to !== index) {
        const next = [...tabs];
        if (next[0].id !== id) next.splice(to, 0, next.splice(index, 1)[0]);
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

  useEffect(() => {
    if (renamingTabId) {
      setTimeout(() => renameInputRef.current?.focus(), 0);
    }
  }, [renamingTabId]);

  function commitRename() {
    if (!renamingTabId) return;
    const trimmed = renameValue.trim();
    if (trimmed) onRenameTab?.(renamingTabId, trimmed);
    setRenamingTabId(null);
  }

  const dragIdx = tabs.findIndex((t) => t.id === dragTabId);
  const target = dragTargetIndex ?? dragIdx;
  const startRename = (tab: Tab) => {
    setRenameValue(tab.customLabel || tab.label);
    setRenamingTabId(tab.id);
  };

  const iconOf = (tab: Tab, index: number) => (
    <>
      {showTabNumbers && tab.type !== "dashboard" && (
        <span className="shrink-0 text-small tabular-nums text-fg-dim">
          {tabNumber(tabs, index)}
        </span>
      )}
      <TabColorMark hostId={tab.host?.id} />
      {tabIcon(tab.type)}
    </>
  );

  const toolsOf = (tab: Tab) => (
    // Every tab keeps the room, so tabs never change width on hover.
    <span
      className={cn(
        "flex items-center",
        tab.id !== activeTabId &&
          "opacity-0 group-hover/tab:opacity-100 group-focus-within/tab:opacity-100 pointer-coarse:opacity-100",
      )}
    >
      {isSessionTabType(tab.type) && (
        <RowEndButton
          always
          tabIndex={-1}
          label={t("nav.refreshTab")}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => onRefreshTab(tab.id)}
        >
          <SyncIcon />
        </RowEndButton>
      )}
      {/* Plugins add small buttons here, invoked with the tab's surface handle. */}
      <ActionSlot
        slotId="tab.inline"
        when={{ tab, handle: tab.terminalRef?.current }}
        context={() => [tab.terminalRef?.current, tab]}
        renderItem={(contribution, invoke) => (
          <RowEndButton
            always
            tabIndex={-1}
            label={t(contribution.titleKey)}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={invoke}
          >
            {contribution.icon && <PluginIcon icon={contribution.icon} />}
          </RowEndButton>
        )}
      />
    </span>
  );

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
            const chip = members[0] === tab && (
              <GroupChip
                name={group!}
                count={members.length}
                folded={folds}
                onToggle={() => setGroupFolded(group!, !folds)}
              />
            );
            const groupEnd = members.at(-1) === tab && (
              <span
                aria-hidden
                className={cn("my-2 shrink-0 self-stretch", kit.lineEnd)}
              />
            );
            // A folded group still shows the tab in front.
            if (folds && !active)
              return (
                <Fragment key={tab.id}>
                  {chip}
                  {groupEnd}
                </Fragment>
              );
            const isDragging = dragTabId === tab.id;
            const dashboard = tab.type === "dashboard";
            const renaming = !dashboard && renamingTabId === tab.id;
            let translateX = 0;
            if (
              dragTabId &&
              !isDragging &&
              dragIdx !== -1 &&
              target !== null &&
              target !== dragIdx
            ) {
              const draggedWidth =
                tabEls.current.get(dragTabId)?.offsetWidth ?? 0;
              if (dragIdx < target && index > dragIdx && index <= target)
                translateX = -draggedWidth * inlineSign();
              else if (dragIdx > target && index < dragIdx && index >= target)
                translateX = draggedWidth * inlineSign();
            }

            const item = (
              <WithMenu
                tab={tab}
                onRename={onRenameTab ? () => startRename(tab) : undefined}
              >
                <BarTab
                  ref={(el) => {
                    if (el) tabEls.current.set(tab.id, el);
                    else tabEls.current.delete(tab.id);
                  }}
                  icon={iconOf(tab, index)}
                  label={
                    dashboard || renaming ? undefined : (
                      <>
                        {tab.label}
                        {group && (
                          <span className="sr-only">
                            {t("nav.inGroup", { name: group })}
                          </span>
                        )}
                      </>
                    )
                  }
                  labelStyle={titleStyle}
                  title={dashboard ? t("nav.dashboard") : tab.label}
                  aria-label={dashboard ? t("nav.dashboard") : undefined}
                  active={active}
                  bottom={bottom}
                  tools={dashboard || renaming ? undefined : toolsOf(tab)}
                  onClose={
                    dashboard || renaming ? undefined : () => onCloseTab(tab.id)
                  }
                  closeLabel={t("nav.close")}
                  onClick={() =>
                    !dragTabId && !didDrag.current && onSetActiveTab(tab.id)
                  }
                  onMouseDown={(e) => {
                    if (e.button === 1 && !dashboard) {
                      e.preventDefault();
                      onCloseTab(tab.id);
                    }
                  }}
                  onPointerDown={(e) => {
                    if (e.button !== 0 || dashboard || renaming) return;
                    e.preventDefault();
                    const el = tabEls.current.get(tab.id);
                    if (!el || !tabBarRef.current) return;
                    const rect = el.getBoundingClientRect();
                    const barRect = tabBarRef.current.getBoundingClientRect();
                    dragData.current = {
                      id: tab.id,
                      index,
                      startX: e.clientX,
                      startY: e.clientY,
                      offsetX: e.clientX - rect.left,
                      width: rect.width,
                      barTop: barRect.top,
                      barHeight: barRect.height,
                      x: rect.left,
                      y: barRect.top,
                    };
                    setDragTabId(tab.id);
                    setDragTargetIndex(index);
                    setDragPos({ x: rect.left, y: barRect.top });
                    (e.currentTarget as HTMLElement).setPointerCapture(
                      e.pointerId,
                    );
                  }}
                  style={{
                    // A transform only while a drag shifts tabs: a lasting
                    // translateX(0) opts each tab out of pixel snapping.
                    transform:
                      dragTabId && !isDragging
                        ? `translateX(${translateX}px)`
                        : undefined,
                    opacity: isDragging ? 0 : 1,
                    cursor: dashboard
                      ? "pointer"
                      : isDragging
                        ? "grabbing"
                        : "grab",
                  }}
                  className={dashboard ? "px-3" : "max-w-tab md:max-w-none"}
                >
                  {renaming && (
                    <input
                      ref={renameInputRef}
                      value={renameValue}
                      aria-label={t("nav.renameTab")}
                      onChange={(e) => setRenameValue(e.target.value)}
                      onBlur={commitRename}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") commitRename();
                        else if (e.key === "Escape") setRenamingTabId(null);
                      }}
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => e.stopPropagation()}
                      className={cn(fieldClass, "h-6 w-compact-list px-1")}
                    />
                  )}
                </BarTab>
              </WithMenu>
            );
            return (
              <Fragment key={tab.id}>
                {chip}
                {item}
                {groupEnd}
              </Fragment>
            );
          })}

          {dragTabId &&
            dragPos &&
            !draggingOut &&
            (() => {
              const tab = tabs.find((t) => t.id === dragTabId)!;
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
                    <span className="min-w-0 truncate" style={titleStyle}>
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
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <IconButton label={t("nav.allTabs")}>
                {bottom ? <ChevronUpIcon /> : <ChevronDownIcon />}
              </IconButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              side={bottom ? "top" : "bottom"}
              className="w-list"
            >
              {tabs.map((tab, index) => (
                <DropdownMenuItem
                  key={tab.id}
                  onSelect={() => onSetActiveTab(tab.id)}
                  className={cn(
                    "group",
                    tab.id !== activeTabId && "text-fg-dim",
                  )}
                  title={tab.type === "dashboard" ? undefined : tab.label}
                >
                  <TabColorMark hostId={tab.host?.id} />
                  {tabIcon(tab.type)}
                  {showTabNumbers && tab.type !== "dashboard" && (
                    <span className="shrink-0 tabular-nums text-fg-dim">
                      {tabNumber(tabs, index)}
                    </span>
                  )}
                  <span className="min-w-0 flex-1 truncate">
                    {tab.type === "dashboard" ? t("nav.dashboard") : tab.label}
                  </span>
                  {tab.group && (
                    <span className="min-w-0 max-w-1/3 truncate text-small text-fg-dim">
                      {tab.group}
                    </span>
                  )}
                  {tab.type !== "dashboard" && (
                    <RowEndButton
                      always
                      label={t("nav.close")}
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={() => onCloseTab(tab.id)}
                    >
                      <XIcon />
                    </RowEndButton>
                  )}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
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
              <IconButton
                label={t("nav.viewMenu")}
                className={
                  rightDockOpen ? "text-link hover:text-link" : undefined
                }
              >
                <KebabHorizontalIcon />
              </IconButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-menu">
              {onToggleRightDock && (
                <DropdownMenuItem onSelect={onToggleRightDock}>
                  <SidebarCollapseIcon />
                  {t("nav.toggleRightDock")}
                </DropdownMenuItem>
              )}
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
