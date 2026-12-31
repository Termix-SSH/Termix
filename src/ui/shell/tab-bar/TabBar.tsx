import { inlineSign } from "@/i18n/direction";
import { Fragment, useRef, useEffect, useState, type ReactNode } from "react";
import { IconButton } from "@/components/button";
import { middleClickClose } from "@/components/close-row";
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
  SyncIcon,
} from "@/components/icons";
import { tabIcon } from "@/shell/tabUtils";
import { isSessionTabType } from "@/registry/tab-registry";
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
import { useActionSlot } from "@/hooks/use-action-slot";
import { useLayout } from "../layout/use-layout";
import { PluginIcon } from "../plugin-icon";
import { TabBarActions } from "./TabBarActions";
import { tabTitleMaxPx, useTabTitleWidth } from "./tab-title-width";
import { GroupChip } from "./GroupChip";
import { AllTabsMenu } from "./AllTabsMenu";
import { CarefulMark } from "@/components/careful-mark";
import { TabColorMark } from "./TabColorMark";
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

/** The small buttons before a tab's close button, nothing when it has none. */
function TabTools({
  tab,
  active,
  onRefresh,
}: {
  tab: Tab;
  active: boolean;
  onRefresh?: () => void;
}) {
  const { t } = useTranslation();
  const handle = tab.terminalRef?.current;
  const inline = useActionSlot("tab.inline", { tab, handle });
  if (!onRefresh && !inline.length) return null;
  return (
    // Every tab keeps the room, so tabs never change width on hover.
    <span
      className={cn(
        "flex items-center empty:hidden",
        !active &&
          "opacity-0 group-hover/tab:opacity-100 group-focus-within/tab:opacity-100 pointer-coarse:opacity-100",
      )}
    >
      {onRefresh && (
        <RowEndButton
          always
          tabIndex={-1}
          label={t("nav.refreshTab")}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={onRefresh}
        >
          <SyncIcon />
        </RowEndButton>
      )}
      {/* Plugins add small buttons here, invoked with the tab's surface handle. */}
      <ActionSlot
        slotId="tab.inline"
        when={{ tab, handle }}
        context={() => [handle, tab]}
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
    <TabTools
      tab={tab}
      active={tab.id === activeTabId}
      onRefresh={
        layout.tabRefreshButton && isSessionTabType(tab.type)
          ? () => onRefreshTab(tab.id)
          : undefined
      }
    />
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
            const onClose =
              dashboard || renaming ? undefined : () => void onCloseTab(tab.id);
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
                        <CarefulMark
                          host={tab.host}
                          className="ms-1 align-middle"
                        />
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
                  onClose={onClose}
                  closeButton={layout.tabCloseButton}
                  closeLabel={t("nav.close")}
                  onClick={() =>
                    !dragTabId && !didDrag.current && onSetActiveTab(tab.id)
                  }
                  {...middleClickClose(onClose)}
                  onPointerDown={(e) => {
                    if (e.button !== 0 || dashboard || renaming) return;
                    // Cancelling a touch press would stop the long press
                    // that opens the tab's menu.
                    if (e.pointerType === "mouse") e.preventDefault();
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
