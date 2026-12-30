import React, { useRef } from "react";
import { useTranslation } from "react-i18next";
import {
  ArrowSwitchIcon,
  ChevronDownIcon,
  ColumnsIcon,
  KebabHorizontalIcon,
  LinkExternalIcon,
  RowsIcon,
  ScreenFullIcon,
  ScreenNormalIcon,
  SquareIcon,
  XCircleIcon,
  XIcon,
} from "@/components/icons";
import { Button, IconButton } from "@/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/dropdown-menu";
import { CarefulMark } from "@/components/careful-mark";
import { kit } from "@/components/kit-looks";
import { cn } from "@/lib/utils";
import { tabIcon } from "@/shell/tabUtils";
import type { PaneNode, Tab } from "@/types/ui-types";
import type { SplitTab } from "./split-tabs";
import { listPanes, MAX_PANES, type PaneEdge } from "./split-tree";
import { beginSplitDrag, endSplitDrag, moveSplitDrag } from "./split-drag";
import { tabLabel } from "@/shell/split/tab-label";

export interface SplitViewActions {
  focusPane: (paneId: string) => void;
  resize: (nodeId: string, sizes: number[]) => void;
  equalize: (nodeId: string) => void;
  splitPane: (
    paneId: string,
    edge: Extract<PaneEdge, "right" | "bottom">,
  ) => void;
  closePane: (paneId: string) => void;
  closeSession: (tabId: string) => void;
  moveToTab: (paneId: string) => void;
  showInPane: (paneId: string, tabId: string | null) => void;
  swapPanes: (firstId: string, secondId: string) => void;
  toggleZoom: (paneId: string) => void;
  /** A divider drag finished, so sessions can fit their new size. */
  resizeEnd: () => void;
}

export interface PaneContext {
  splitTab: SplitTab;
  tabsById: Map<string, Tab>;
  /** Tabs outside any split, offered in each pane's switcher. */
  freeTabs: Tab[];
  paneIndexById: Map<string, number>;
  paneCount: number;
  isMobile: boolean;
  resizing: boolean;
  actions: SplitViewActions;
  onPaneContentRef: (paneId: string, el: HTMLDivElement | null) => void;
  renderEmptyPane: (paneId: string, paneIndex: number) => React.ReactNode;
  /** The pane's own tool row, for a pane that holds a host. */
  renderPaneTools?: (
    paneId: string,
    paneIndex: number,
    tab: Tab,
  ) => React.ReactNode;
  renderPaneLayout?: (paneId: string) => React.ReactNode;
  setResizing: (resizing: boolean) => void;
}

const DRAG_THRESHOLD = 5;

export const SPLIT_RIGHT_KEYS = "Ctrl+Shift+\\";
export const SPLIT_DOWN_KEYS = "Ctrl+Shift+-";
export const ZOOM_KEYS = "Ctrl+Shift+Enter";

/** The pane's number; the accent one is the pane the tool row acts on. */
export function PaneIndex({
  index,
  focused,
}: {
  index: number;
  focused: boolean;
}) {
  return (
    <span
      data-pane-index=""
      className={cn(
        "flex h-4 min-w-4 shrink-0 items-center justify-center rounded-pill px-1 font-mono text-small",
        focused
          ? `text-accent-fg ${kit.accentFill}`
          : `text-fg-dim ${kit.hoverFill}`,
      )}
    >
      {index}
    </span>
  );
}

function ShowHereMenu({
  pane,
  tab,
  focused,
  ctx,
}: {
  pane: PaneNode;
  tab: Tab | null;
  focused: boolean;
  ctx: PaneContext;
}) {
  const { t } = useTranslation();
  const label = tab ? tabLabel(tab) : t("splitScreen.emptyTitle");
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          className={cn(
            "min-w-0 max-w-form-label shrink justify-start px-1",
            focused && "text-fg",
          )}
          title={t("splitScreen.showHere")}
        >
          {tab && tabIcon(tab.type)}
          <span className={cn("truncate", tab && "font-strong")}>{label}</span>
          <ChevronDownIcon />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-sidebar">
        <DropdownMenuLabel>{t("splitScreen.showHere")}</DropdownMenuLabel>
        {ctx.freeTabs.length === 0 && (
          <DropdownMenuItem disabled>
            <SquareIcon />
            {t("splitScreen.noOpenTabs")}
          </DropdownMenuItem>
        )}
        {ctx.freeTabs.map((free) => (
          <DropdownMenuItem
            key={free.id}
            onSelect={() => ctx.actions.showInPane(pane.id, free.id)}
          >
            {tabIcon(free.type)}
            <span className="truncate">{tabLabel(free)}</span>
          </DropdownMenuItem>
        ))}
        {tab && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onSelect={() => ctx.actions.showInPane(pane.id, null)}
            >
              <SquareIcon />
              {t("splitScreen.clearPane")}
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function PaneMenu({
  pane,
  tab,
  ctx,
}: {
  pane: PaneNode;
  tab: Tab | null;
  ctx: PaneContext;
}) {
  const { t } = useTranslation();
  const { actions, splitTab, paneIndexById, tabsById } = ctx;
  const panes = listPanes(splitTab.split.root);
  const otherPanes = panes.filter((other) => other.id !== pane.id);
  const full = panes.length >= MAX_PANES;
  const fullTitle = full
    ? t("splitScreen.maxPanes", { count: MAX_PANES })
    : undefined;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton label={t("splitScreen.paneActions")}>
          <KebabHorizontalIcon />
        </IconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-menu">
        {!ctx.isMobile && (
          <>
            <DropdownMenuItem
              disabled={full}
              title={fullTitle}
              onSelect={() => actions.splitPane(pane.id, "right")}
            >
              <ColumnsIcon />
              {t("splitScreen.splitRight")}
              <DropdownMenuShortcut>{SPLIT_RIGHT_KEYS}</DropdownMenuShortcut>
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={full}
              title={fullTitle}
              onSelect={() => actions.splitPane(pane.id, "bottom")}
            >
              <RowsIcon />
              {t("splitScreen.splitDown")}
              <DropdownMenuShortcut>{SPLIT_DOWN_KEYS}</DropdownMenuShortcut>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
          </>
        )}
        {tab && (
          <>
            <DropdownMenuItem onSelect={() => actions.moveToTab(pane.id)}>
              <LinkExternalIcon />
              {t("splitScreen.moveToTab")}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => actions.closeSession(tab.id)}>
              <XCircleIcon />
              {t("splitScreen.closeSession")}
            </DropdownMenuItem>
          </>
        )}
        {otherPanes.length > 0 && (
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <ArrowSwitchIcon />
              {t("splitScreen.swapWith")}
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="w-list">
              {otherPanes.map((other) => {
                const otherTab = other.tabId
                  ? tabsById.get(other.tabId)
                  : undefined;
                const otherIndex = paneIndexById.get(other.id) ?? 0;
                return (
                  <DropdownMenuItem
                    key={other.id}
                    onSelect={() => actions.swapPanes(pane.id, other.id)}
                  >
                    {otherTab ? tabIcon(otherTab.type) : <SquareIcon />}
                    <span className="truncate">
                      {otherTab
                        ? t("splitScreen.paneItem", {
                            index: otherIndex,
                            label: tabLabel(otherTab),
                          })
                        : t("splitScreen.paneEmptyItem", { index: otherIndex })}
                    </span>
                  </DropdownMenuItem>
                );
              })}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        )}
        {(tab || otherPanes.length > 0) && <DropdownMenuSeparator />}
        <DropdownMenuItem
          variant="destructive"
          onSelect={() => actions.closePane(pane.id)}
        >
          <XIcon />
          {t("splitScreen.closePane")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * A pane's header: its number, what it shows, its own host tools, zoom and
 * the pane menu. Drag it to move the pane. The pane the tool row acts on
 * has the accent along its top.
 */
export function PaneHeader({
  pane,
  tab,
  focused,
  ctx,
}: {
  pane: PaneNode;
  tab: Tab | null;
  focused: boolean;
  ctx: PaneContext;
}) {
  const { t } = useTranslation();
  const { actions, splitTab, paneIndexById } = ctx;
  const index = paneIndexById.get(pane.id) ?? 0;
  const zoomed = splitTab.split.zoomedPaneId === pane.id;
  const drag = useRef<{ x: number; y: number; started: boolean } | null>(null);
  const tools = tab ? ctx.renderPaneTools?.(pane.id, index, tab) : null;

  function onPointerDown(event: React.PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || ctx.isMobile || !tab) return;
    // The header's menus render in portals, and React still bubbles their
    // events up to here. Only presses on the header itself start a drag.
    const target = event.target as HTMLElement;
    if (!event.currentTarget.contains(target)) return;
    if (target.closest("button")) return;
    drag.current = { x: event.clientX, y: event.clientY, started: false };
  }

  function onPointerMove(event: React.PointerEvent<HTMLDivElement>) {
    const state = drag.current;
    if (!state || !tab) return;
    // Released outside the header before it became a drag.
    if (!state.started && event.buttons === 0) {
      drag.current = null;
      return;
    }
    if (!state.started) {
      const moved = Math.hypot(
        event.clientX - state.x,
        event.clientY - state.y,
      );
      if (moved < DRAG_THRESHOLD) return;
      state.started = true;
      // Captured only once it is really a drag, so a plain click stays a click.
      event.currentTarget.setPointerCapture(event.pointerId);
      beginSplitDrag(
        {
          kind: "pane",
          splitTabId: splitTab.id,
          paneId: pane.id,
          label: tabLabel(tab),
        },
        event.clientX,
        event.clientY,
      );
      return;
    }
    moveSplitDrag(event.clientX, event.clientY);
  }

  function finishDrag(commit: boolean) {
    const started = drag.current?.started;
    drag.current = null;
    if (started) endSplitDrag(commit);
  }

  return (
    <div
      data-split-pane-header
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={() => finishDrag(true)}
      onPointerCancel={() => finishDrag(false)}
      onLostPointerCapture={() => finishDrag(false)}
      className={cn(
        "card-head flex h-tool-row shrink-0 items-center gap-1 px-1 text-small select-none pointer-coarse:h-touch",
        kit.content,
        kit.lineBottom,
        focused && ctx.paneCount > 1 && kit.pickedTop,
        tab && !ctx.isMobile && "cursor-grab active:cursor-grabbing",
      )}
    >
      <PaneIndex index={index} focused={focused} />
      <ShowHereMenu pane={pane} tab={tab} focused={focused} ctx={ctx} />
      <CarefulMark host={tab?.host} />
      {/* Only whole tools show; the rest wrap out of sight. */}
      <div className="flex h-full min-w-0 flex-1 flex-wrap items-center gap-x-1 gap-y-3 overflow-hidden py-1 pointer-coarse:py-0">
        {tools}
      </div>
      {focused && ctx.renderPaneLayout?.(pane.id)}
      {!ctx.isMobile && ctx.paneCount > 1 && (
        <IconButton
          label={zoomed ? t("splitScreen.unzoom") : t("splitScreen.zoom")}
          aria-pressed={zoomed}
          onClick={() => actions.toggleZoom(pane.id)}
        >
          {zoomed ? <ScreenNormalIcon /> : <ScreenFullIcon />}
        </IconButton>
      )}
      <PaneMenu pane={pane} tab={tab} ctx={ctx} />
    </div>
  );
}
