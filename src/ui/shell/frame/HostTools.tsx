import type { ReactNode } from "react";
import { useToolDrag } from "./tool-drag";
import { useTranslation } from "@/app-api";
import { Button, IconButton } from "@/components/button";
import { ColorMark } from "@/components/color-mark";
import { useHostColor } from "@/sidebar/host-colors";
import { ToolTab } from "@/components/frame-kit";
import { moveBetweenTabs } from "@/components/tab-keys";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/tooltip";
import { Pane, ToolRow } from "@/components/pane";
import {
  CodeSquareIcon,
  CopyIcon,
  DashboardIcon,
  KebabHorizontalIcon,
  PencilIcon,
  SidebarExpandIcon,
  SyncIcon,
  XIcon,
} from "@/components/icons";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger,
} from "@/components/context-menu";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "@/components/dropdown-menu";
import {
  hostActionsFor,
  runHostAction,
  useHostActions,
} from "@/sidebar/host-contributions";
import { canOpenHostEditor } from "@/hosts/editor/host-permissions";
import type { Host, Tab } from "@/types/ui-types";
import { useShellController } from "@/shell/controller/shell-context";
import { SplitLayoutMenu } from "../split/SplitLayoutMenu";
import {
  companionApplies,
  companionKey,
  toggleCompanion,
  useCompanionDefs,
  useCompanionState,
} from "../terminal-side-list";
import { ActionSlot, ComponentSlot } from "../ActionSlot";
import { invokeAction } from "../action-registry";
import { getTabType } from "../tab-registry";
import { tabIcon } from "../tabUtils";
import { frontTab } from "./open-page";
import { TabMenuItems } from "./TabMenu";
import {
  hiddenMoreItem,
  hostToolLayout,
  toolTabLabel,
  type ToolSlot,
} from "./tool-tabs";

/** A right click menu for a tool that has a tab open. */
function WithTabMenu({ tab, children }: { tab?: Tab; children: ReactNode }) {
  if (!tab) return <>{children}</>;
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ContextMenuContent>
        <TabMenuItems tab={tab} menu="context" hostTool />
      </ContextMenuContent>
    </ContextMenu>
  );
}

export function HostTools({ side }: { side: boolean }) {
  const { t } = useTranslation();
  const { tabs, split, hosts, callbacks } = useShellController();
  const all = useHostActions();
  const lists = useCompanionDefs();
  const active = frontTab(tabs.list, tabs.activeId);
  const host = active?.host;
  const drag = useToolDrag(tabs.list);
  const sideList = useCompanionState(active ? companionKey(active) : "");
  const color = useHostColor(host?.id);
  const sideLists = active
    ? lists.filter((def) => companionApplies(def, active))
    : [];
  const splitMenu = (
    <SplitLayoutMenu
      activeIsSplit={!!split.active}
      canAddPane={!split.activeFull}
      onSplit={(edge) => split.handleAction({ kind: "splitActive", edge })}
      onPreset={(presetId) => split.handleAction({ kind: "preset", presetId })}
    />
  );
  // A split keeps its row while an empty or hostless pane is focused, so
  // the panes never jump and the split menu stays in reach.
  const splitOnly = split.active ? (
    side ? (
      <Pane className="flex w-list shrink-0 flex-col p-2">
        <div className="flex items-center gap-1">{splitMenu}</div>
      </Pane>
    ) : (
      <ToolRow>
        <div className="ms-auto flex items-center gap-1 ps-2">{splitMenu}</div>
      </ToolRow>
    )
  ) : null;
  if (!active || !host) return splitOnly;
  const actions = hostActionsFor(all, host);
  // A plugin session on a made up host (a serial port) has no host tools.
  const hostTab =
    active.type === "host-overview" ||
    actions.some((a) => a.tabType === active.type) ||
    hosts.list.some((h) => h.id === host.id);
  if (!hostTab) return splitOnly;
  const hostTabs = tabs.list.filter((tab) => tab.host?.id === host.id);
  const layout = hostToolLayout(actions, hostTabs);
  const closeLabel = t("nav.close");
  // In a split the row acts on the focused pane, so the split stays.
  const paneId = split.active ? split.focusedPaneId : null;
  const aim = () => {
    if (paneId) split.aimFocusedPane();
  };
  /** Files opened beside a terminal start in the folder its shell went to. */
  const inShellFolder = ({ action }: ToolSlot) => {
    if (!action || active.type !== "terminal") return action;
    const handle = tabs.handleFor(active.id) as {
      shellFolder?: () => string | null;
    } | null;
    const path = handle?.shellFolder?.();
    if (!path) return action;
    const run: typeof action.run = (target, shell) =>
      shell.openTab(target, "files", { data: { initialPath: path } });
    return { ...action, run };
  };
  const titleOf = (slot: ToolSlot) =>
    slot.action ? t(slot.action.titleKey) : t("frame.overview");
  const select = (slot: ToolSlot) => {
    const action = slot.type === "files" ? inShellFolder(slot) : slot.action;
    if (paneId) split.showTool(paneId, host, { type: slot.type }, action);
    else if (slot.open) tabs.setActive(slot.open.id);
    else if (action) runHostAction(action, host, callbacks);
    else tabs.open(host, "host-overview");
  };
  const show = (tab: Tab) => {
    if (paneId) split.showTool(paneId, host, { tabId: tab.id });
    else tabs.setActive(tab.id);
  };
  const iconOf = (slot: ToolSlot) =>
    slot.action ? <slot.action.icon /> : <DashboardIcon />;
  const typeTitle = (tab: Tab) => {
    const key = getTabType(tab.type)?.titleKey;
    return key ? t(key) : tab.type;
  };
  const extraTab = (tab: Tab, index: number, icon: ReactNode) => {
    const label = toolTabLabel(tab, host, typeTitle(tab), index);
    const close = () => void tabs.close(tab.id);
    return (
      <WithTabMenu key={tab.id} tab={tab}>
        <ToolTab
          {...drag(tab)}
          stacked={side}
          icon={icon}
          active={active.id === tab.id}
          onClick={() => show(tab)}
          onClose={close}
          closeLabel={closeLabel}
        >
          {label}
        </ToolTab>
      </WithTabMenu>
    );
  };
  const toolButtons = layout.tools.map((slot) => (
    <div key={slot.type} className={side ? "flex flex-col gap-1" : "contents"}>
      <WithTabMenu tab={slot.open}>
        <ToolTab
          {...drag(slot.open)}
          stacked={side}
          icon={iconOf(slot)}
          active={!!slot.open && active.id === slot.open.id}
          onClick={() => select(slot)}
        >
          {titleOf(slot)}
        </ToolTab>
      </WithTabMenu>
      {slot.extra.map((tab, i) => extraTab(tab, i + 2, iconOf(slot)))}
    </div>
  ));
  const looseButtons = layout.loose.map((tab) =>
    extraTab(
      tab,
      layout.loose.filter((other) => other.type === tab.type).indexOf(tab) + 1,
      tabIcon(tab.type),
    ),
  );
  const more = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        {side ? (
          <Button variant="ghost" className="w-full justify-start gap-2 px-3">
            <KebabHorizontalIcon className="self-center" />
            <span>{t("frame.moreTools")}</span>
          </Button>
        ) : (
          <IconButton label={t("frame.moreTools")}>
            <KebabHorizontalIcon />
          </IconButton>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <MoreActions host={host} actions={layout.more} aim={aim} />
        {layout.more.length > 0 && <DropdownMenuSeparator />}
        <DropdownMenuItem
          onSelect={() => {
            aim();
            // The terminal's own action starts the copy in the same folder.
            if (active.type === "terminal")
              void invokeAction(
                "terminal.duplicateTab",
                tabs.handleFor(active.id),
                active,
              );
            else tabs.connectHost(host, active.type, { forceNewTab: true });
          }}
        >
          <CopyIcon />
          {t("frame.duplicateTab")}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => tabs.refresh(active.id)}>
          <SyncIcon />
          {t("frame.reconnect")}
        </DropdownMenuItem>
        <ActionSlot
          slotId="tab.menu"
          when={{ tab: active, handle: tabs.handleFor(active.id) }}
          context={() => [tabs.handleFor(active.id), active]}
          renderItem={(item, invoke) =>
            hiddenMoreItem(item.actionId, layout) ? null : (
              <DropdownMenuItem
                onSelect={() => {
                  aim();
                  invoke();
                }}
              >
                {item.icon && <item.icon />}
                {t(item.titleKey)}
              </DropdownMenuItem>
            )
          }
        />
        <DropdownMenuSeparator />
        <DropdownMenuItem
          variant="danger"
          onSelect={() => void tabs.close(active.id)}
        >
          <XIcon />
          {t("frame.closeTool")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
  // A colored host is named in its row, so it can't be mistaken for another.
  const marked = color && (
    <div className="flex min-w-0 shrink-0 items-center gap-1 px-1 text-small text-fg">
      <ColorMark color={color} />
      <span className="max-w-tab truncate">{host.name}</span>
    </div>
  );
  const buttons = (
    <div
      className={
        side
          ? "flex flex-wrap items-center gap-1"
          : "ms-auto flex items-center gap-1 ps-2"
      }
    >
      <ActionSlot
        slotId="tab.inline"
        hideLabels
        when={{ tab: active, handle: tabs.handleFor(active.id) }}
        context={() => [tabs.handleFor(active.id), active]}
      />
      {active.type === "terminal" && (
        <ComponentSlot
          slotId="terminal.tools"
          props={{
            targetTab: active,
            lists: sideLists.map((def) => ({
              id: def.id,
              label: def.titleKey ? t(def.titleKey) : def.id,
              icon: def.icon,
              open: () => toggleCompanion(active, def.id),
            })),
            onSplit: split.activeFull
              ? undefined
              : () =>
                  split.handleAction({ kind: "splitActive", edge: "right" }),
          }}
        />
      )}
      {splitMenu}
      {active.type === "terminal" && sideLists.length > 0 ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              aria-label={t("frame.sideList")}
              aria-pressed={sideList.openId !== null}
              aria-keyshortcuts="Control+Shift+L"
              onClick={() => toggleCompanion(active)}
            >
              <SidebarExpandIcon />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{t("frame.sideListHint")}</TooltipContent>
        </Tooltip>
      ) : (
        <IconButton
          label={t("frame.snippets")}
          onClick={() => callbacks.openRailView("snippets")}
        >
          <CodeSquareIcon />
        </IconButton>
      )}
      {canOpenHostEditor(host) && (
        <IconButton
          label={t("hosts.editHostAction")}
          onClick={() => hosts.edit(host)}
        >
          <PencilIcon />
        </IconButton>
      )}
    </div>
  );
  if (side)
    return (
      <Pane className="flex w-list shrink-0 flex-col gap-1 overflow-y-auto p-2">
        {marked}
        <div
          role="tablist"
          onKeyDown={moveBetweenTabs}
          aria-label={t("frame.tools")}
          aria-orientation="vertical"
          className="flex flex-col gap-1"
        >
          {toolButtons}
          {looseButtons}
        </div>
        {more}
        {buttons}
      </Pane>
    );
  return (
    <ToolRow>
      {marked}
      <div
        role="tablist"
        onKeyDown={moveBetweenTabs}
        aria-label={t("frame.tools")}
        className="flex shrink-0 items-center gap-1"
      >
        {toolButtons}
        {looseButtons}
      </div>
      {more}
      {buttons}
    </ToolRow>
  );
}

/** Host actions with no tab: one target runs, several become a sub menu. */
function MoreActions({
  host,
  actions,
  aim,
}: {
  host: Host;
  actions: ReturnType<typeof hostToolLayout>["more"];
  /** Sends what the item opens to the focused pane of a split. */
  aim: () => void;
}) {
  const { t } = useTranslation();
  const { callbacks } = useShellController();
  return actions.map((action) => {
    const items = action.items?.(host) ?? [];
    const label = action.label?.(host) ?? t(action.titleKey);
    if (items.length > 1)
      return (
        <DropdownMenuSub key={action.id}>
          <DropdownMenuSubTrigger>
            <action.icon />
            {label}
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            {items.map((item) => (
              <DropdownMenuItem
                key={item.id}
                onSelect={() => {
                  aim();
                  item.run(host, callbacks);
                }}
              >
                {item.label}
              </DropdownMenuItem>
            ))}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      );
    return (
      <DropdownMenuItem
        key={action.id}
        onSelect={() => {
          aim();
          if (items.length) items[0].run(host, callbacks);
          else runHostAction(action, host, callbacks);
        }}
      >
        <action.icon />
        {label}
      </DropdownMenuItem>
    );
  });
}
