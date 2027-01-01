import { Fragment } from "react";
import { useTranslation } from "@/app-api";
import {
  ContextMenuCheckboxItem,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
} from "@/components/context-menu";
import {
  DropdownMenuCheckboxItem,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "@/components/dropdown-menu";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  ArrowSwitchIcon,
  ColumnsIcon,
  HistoryIcon,
  LinkExternalIcon,
  PencilIcon,
  PlugIcon,
  PlusIcon,
  RowsIcon,
  StackIcon,
  SyncIcon,
  UnfoldIcon,
  XIcon,
} from "@/components/icons";
import { inToolRow } from "./tool-tabs";
import { PluginIcon } from "@/shell/plugin-icon";
import { canOpenHostEditor } from "@/hosts/editor/host-permissions";
import type { Tab } from "@/types/ui-types";
import { useActionSlot } from "@/hooks/use-action-slot";
import { hasFeatureFrontend } from "@/registry/feature-frontends";
import { invokeAction } from "@/registry/action-registry";
import { useClosedTabs } from "../closed-tabs";
import { popoutTarget } from "../popout";
import { useShortcutKeys } from "../shortcut-keys";
import { useShellController } from "@/shell/controller/shell-context";
import { HostColorMenu } from "./HostColorMenu";
import { canJoinSplit, isSplitTab } from "../split/split-tabs";
import { askGroupName, groupNames } from "../tab-groups";
import { MAX_PANES } from "../split/split-tree";
import { getTabType, isSessionTabType } from "@/registry/tab-registry";

const PARTS = {
  context: {
    Check: ContextMenuCheckboxItem,
    Item: ContextMenuItem,
    Label: ContextMenuLabel,
    Separator: ContextMenuSeparator,
    Shortcut: ContextMenuShortcut,
    Sub: ContextMenuSub,
    SubContent: ContextMenuSubContent,
    SubTrigger: ContextMenuSubTrigger,
  },
  dropdown: {
    Check: DropdownMenuCheckboxItem,
    Item: DropdownMenuItem,
    Label: DropdownMenuLabel,
    Separator: DropdownMenuSeparator,
    Shortcut: DropdownMenuShortcut,
    Sub: DropdownMenuSub,
    SubContent: DropdownMenuSubContent,
    SubTrigger: DropdownMenuSubTrigger,
  },
};

/** The closed tabs of this window, newest first, to bring one back. */
function ReopenClosedMenu({ menu }: { menu: keyof typeof PARTS }) {
  const { t } = useTranslation();
  const { tabs } = useShellController();
  const closed = useClosedTabs();
  const keys = useShortcutKeys("reopenClosedTab");
  const { Item, Sub, SubTrigger, SubContent, Shortcut } = PARTS[menu];
  if (!closed.length) return null;
  return (
    <Sub>
      <SubTrigger>
        <HistoryIcon />
        {t("nav.reopenClosedTab")}
      </SubTrigger>
      <SubContent>
        {closed.map((entry, index) => (
          <Item key={entry.id} onSelect={() => tabs.reopenClosed(entry.id)}>
            <span className="min-w-0 flex-1 truncate">{entry.label}</span>
            <span className="text-fg-dim">
              {t(getTabType(entry.type)?.titleKey ?? entry.type)}
            </span>
            {index === 0 && keys && <Shortcut>{keys.join("+")}</Shortcut>}
          </Item>
        ))}
      </SubContent>
    </Sub>
  );
}

/** Puts the tab in a named group, a new one, or takes it out. */
function GroupMenu({ tab, menu }: { tab: Tab; menu: keyof typeof PARTS }) {
  const { t } = useTranslation();
  const { tabs } = useShellController();
  const { Check, Item, Separator, Sub, SubTrigger, SubContent } = PARTS[menu];
  return (
    <Sub>
      <SubTrigger>
        <StackIcon />
        {t("nav.tabGroup")}
      </SubTrigger>
      <SubContent>
        {groupNames(tabs.list).map((name) => (
          <Check
            key={name}
            checked={tab.group === name}
            onSelect={() => tabs.setGroup(tab.id, name)}
          >
            <span className="min-w-0 truncate">{name}</span>
          </Check>
        ))}
        {tab.group && (
          <Item onSelect={() => tabs.setGroup(tab.id, null)}>
            {t("nav.noGroup")}
          </Item>
        )}
        {groupNames(tabs.list).length > 0 && <Separator />}
        <Item onSelect={() => askGroupName(tab.id)}>
          <PlusIcon />
          {t("nav.newGroup")}
        </Item>
      </SubContent>
    </Sub>
  );
}

/** More plugin items than this go in a menu of their own. */
const MAX_PLUGIN_ITEMS = 3;

/** What features and plugins add to the menu of a tab. */
export function TabSlotItems({
  tab,
  menu,
  hide,
  before,
}: {
  tab: Tab;
  menu: keyof typeof PARTS;
  hide: (actionId: string) => boolean;
  /** Runs before the item does. */
  before?: () => void;
}) {
  const { t } = useTranslation();
  const { tabs } = useShellController();
  const { Item, Sub, SubTrigger, SubContent } = PARTS[menu];
  const items = useActionSlot("tab.menu", {
    tab,
    handle: tabs.handleFor(tab.id),
  }).filter(
    (item) =>
      item.kind !== "component" && item.kind !== "data" && !hide(item.actionId),
  );
  const fromPlugin = (item: (typeof items)[number]) =>
    !!item.pluginId && !hasFeatureFrontend(item.pluginId);
  const plugins = items.filter(fromPlugin);
  const row = (item: (typeof items)[number]) => (
    <Item
      key={item.actionId}
      onSelect={() => {
        before?.();
        invokeAction(item.actionId, tabs.handleFor(tab.id), tab).catch(
          (error) => console.error(`[actions] ${item.actionId} failed`, error),
        );
      }}
    >
      {item.icon && <PluginIcon icon={item.icon} />}
      {t(item.titleKey)}
    </Item>
  );
  if (plugins.length <= MAX_PLUGIN_ITEMS) return <>{items.map(row)}</>;
  return (
    <>
      {items.filter((item) => !fromPlugin(item)).map(row)}
      <Sub>
        <SubTrigger>
          <PlugIcon />
          {t("nav.plugins")}
        </SubTrigger>
        <SubContent>{plugins.map(row)}</SubContent>
      </Sub>
    </>
  );
}

/**
 * What a right click on a tab offers, the same for a tab bar tab and a tool
 * in the tool row: refresh, edit host, plugin items, split and close.
 */
export function TabMenuItems({
  tab,
  menu,
  onRename,
  hostTool = false,
}: {
  tab: Tab;
  menu: keyof typeof PARTS;
  /** Rename in place, where the tab shows its label. */
  onRename?: () => void;
  hostTool?: boolean;
}) {
  const { t } = useTranslation();
  const { tabs, hosts, split, isMobile } = useShellController();
  const { Item, Label, Separator, Sub, SubTrigger, SubContent } = PARTS[menu];
  const toWindow = !isMobile && popoutTarget(tab) && (
    <Item onSelect={() => tabs.moveToWindow(tab.id)}>
      <LinkExternalIcon />
      {t("nav.moveToWindow")}
    </Item>
  );
  const saved = hosts.list.find((host) => host.id === tab.host?.id);
  const editable = saved && canOpenHostEditor(saved) ? saved : undefined;
  const run = split.handleAction;
  const others = tabs.topLevel.filter(
    (other) => other.id !== tab.id && other.type !== "dashboard",
  );
  // One at a time, each can ask first.
  const closeOthers = async () => {
    for (const other of others) await tabs.close(other.id);
  };
  const canOpenMore =
    hostTool &&
    tab.host &&
    [
      "terminal",
      "files",
      "host-metrics",
      "rdp",
      "vnc",
      "ard",
      "rustdesk",
      "moonlight",
      "telnet",
      "docker",
    ].includes(tab.type);
  return (
    <>
      {isSessionTabType(tab.type) && (
        <Item onSelect={() => tabs.refresh(tab.id)}>
          <SyncIcon />
          {t("nav.refreshTab")}
        </Item>
      )}
      <Item onSelect={() => tabs.reconnectAll()}>
        <SyncIcon />
        {t("nav.reconnectDisconnectedTerminals")}
      </Item>
      {editable && (
        <Item onSelect={() => hosts.edit(editable)}>
          <PencilIcon />
          {t("hosts.editHostAction")}
        </Item>
      )}
      {saved && <HostColorMenu host={saved} menu={menu} />}
      {canOpenMore && (
        <Item
          onSelect={() =>
            tabs.connectHost(tab.host!, tab.type, { forceNewTab: true })
          }
        >
          <PlusIcon />
          {t("frame.newToolTab", {
            tool: t(getTabType(tab.type)?.titleKey ?? tab.type),
          })}
        </Item>
      )}
      {tab.type !== "dashboard" && !tab.parentSplitTabId && (
        <GroupMenu tab={tab} menu={menu} />
      )}
      <TabSlotItems
        tab={tab}
        menu={menu}
        hide={(id) => hostTool && inToolRow(id)}
      />
      {onRename ? (
        <Sub>
          <SubTrigger>
            <ArrowSwitchIcon />
            {t("nav.moveTab")}
          </SubTrigger>
          <SubContent>
            {([-1, 1] as const).map((by) => {
              const at = tabs.topLevel.findIndex(
                (other) => other.id === tab.id,
              );
              const other = tabs.topLevel[at + by];
              return (
                <Item
                  key={by}
                  disabled={!other || other.type === "dashboard"}
                  onSelect={() => {
                    const next = [...tabs.topLevel];
                    [next[at], next[at + by]] = [next[at + by], next[at]];
                    tabs.reorder(next);
                  }}
                >
                  {by < 0 ? <ArrowLeftIcon /> : <ArrowRightIcon />}
                  {t(by < 0 ? "nav.moveTabBack" : "nav.moveTabOn")}
                </Item>
              );
            })}
            {toWindow}
          </SubContent>
        </Sub>
      ) : (
        toWindow
      )}
      {onRename && (
        <Item onSelect={onRename}>
          <PencilIcon />
          {t("nav.renameTab")}
        </Item>
      )}
      {isSplitTab(tab) && (
        <>
          <Separator />
          <Item onSelect={() => run({ kind: "unsplit", splitTabId: tab.id })}>
            <UnfoldIcon />
            {t("splitScreen.unsplit")}
          </Item>
        </>
      )}
      {canJoinSplit(tab) && (
        <>
          <Separator />
          <Item
            onSelect={() =>
              run({ kind: "split", tabId: tab.id, edge: "right" })
            }
          >
            <ColumnsIcon />
            {t("splitScreen.splitRight")}
          </Item>
          <Item
            onSelect={() =>
              run({ kind: "split", tabId: tab.id, edge: "bottom" })
            }
          >
            <RowsIcon />
            {t("splitScreen.splitDown")}
          </Item>
          {split.summaries.map((summary) => (
            <Fragment key={summary.id}>
              <Separator />
              <Label className="truncate">
                {t("splitScreen.addToSplit", { split: summary.label })}
              </Label>
              {summary.panes.map((pane) => (
                <Item
                  key={pane.id}
                  onSelect={() =>
                    run({
                      kind: "addToPane",
                      tabId: tab.id,
                      splitTabId: summary.id,
                      paneId: pane.id,
                    })
                  }
                >
                  <span
                    className={pane.label ? "truncate" : "truncate text-fg-dim"}
                  >
                    {pane.label
                      ? t("splitScreen.paneItem", {
                          index: pane.index,
                          label: pane.label,
                        })
                      : t("splitScreen.paneEmptyItem", { index: pane.index })}
                  </span>
                </Item>
              ))}
              {(["right", "bottom"] as const).map((edge) => (
                <Item
                  key={edge}
                  disabled={summary.full}
                  title={
                    summary.full
                      ? t("splitScreen.maxPanes", { count: MAX_PANES })
                      : undefined
                  }
                  onSelect={() =>
                    run({
                      kind: "addPane",
                      tabId: tab.id,
                      splitTabId: summary.id,
                      edge,
                    })
                  }
                >
                  <PlusIcon />
                  {edge === "right"
                    ? t("splitScreen.newPaneRight")
                    : t("splitScreen.newPaneBelow")}
                </Item>
              ))}
            </Fragment>
          ))}
        </>
      )}
      <Separator />
      <ReopenClosedMenu menu={menu} />
      {onRename && others.length > 0 && (
        <Item onSelect={() => void closeOthers()}>
          <XIcon />
          {t("nav.closeOtherTabs")}
        </Item>
      )}
      <Item variant="danger" onSelect={() => void tabs.close(tab.id)}>
        <XIcon />
        {t("nav.close")}
      </Item>
    </>
  );
}
