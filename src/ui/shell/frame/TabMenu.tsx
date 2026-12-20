import { Fragment } from "react";
import { useTranslation } from "@/app-api";
import {
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
} from "@/components/context-menu";
import {
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from "@/components/dropdown-menu";
import {
  ColumnsIcon,
  PencilIcon,
  PlusIcon,
  RowsIcon,
  SyncIcon,
  UnfoldIcon,
  XIcon,
} from "@/components/icons";
import { PluginIcon } from "@/features/classic-layout/plugin-icon";
import { canOpenHostEditor } from "@/hosts/editor/host-permissions";
import type { Tab } from "@/types/ui-types";
import { ActionSlot } from "../ActionSlot";
import { useShellController } from "../controller/ShellControllerProvider";
import { canJoinSplit, isSplitTab } from "../split/split-tabs";
import { MAX_PANES } from "../split/split-tree";
import { isSessionTabType } from "../tab-registry";

const PARTS = {
  context: {
    Item: ContextMenuItem,
    Label: ContextMenuLabel,
    Separator: ContextMenuSeparator,
  },
  dropdown: {
    Item: DropdownMenuItem,
    Label: DropdownMenuLabel,
    Separator: DropdownMenuSeparator,
  },
};

/**
 * What a right click on a tab offers, the same for a tab bar tab and a tool
 * in the tool row: refresh, edit host, plugin items, split and close.
 */
export function TabMenuItems({
  tab,
  menu,
  onRename,
}: {
  tab: Tab;
  menu: keyof typeof PARTS;
  /** Rename in place, where the tab shows its label. */
  onRename?: () => void;
}) {
  const { t } = useTranslation();
  const { tabs, hosts, split } = useShellController();
  const { Item, Label, Separator } = PARTS[menu];
  const saved = hosts.list.find((host) => host.id === tab.host?.id);
  const editable = saved && canOpenHostEditor(saved) ? saved : undefined;
  const run = split.handleAction;
  const handle = tabs.handleFor(tab.id);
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
      <ActionSlot
        slotId="tab.menu"
        when={{ tab, handle }}
        context={() => [tabs.handleFor(tab.id), tab]}
        renderItem={(item, invoke) => (
          <Item onSelect={invoke}>
            {item.icon && <PluginIcon icon={item.icon} />}
            {t(item.titleKey)}
          </Item>
        )}
      />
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
      <Item variant="danger" onSelect={() => void tabs.close(tab.id)}>
        <XIcon />
        {t("nav.close")}
      </Item>
    </>
  );
}
