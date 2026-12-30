import { useTranslation } from "react-i18next";
import { DashboardIcon } from "@/components/icons";
import { ToolTab } from "@/components/frame-kit";
import { hostActionsFor, useHostActions } from "@/registry/host-contributions";
import type { Tab } from "@/types/ui-types";
import { useShell } from "@/shell/controller/shell-context";
import { hostToolLayout } from "../frame/tool-tabs";

/**
 * A host pane's own tools, one icon pill each. Picking one changes only this
 * pane, so the split stays.
 */
export function PaneTools({
  paneId,
  paneIndex,
  tab,
}: {
  paneId: string;
  paneIndex: number;
  tab: Tab;
}) {
  const { t } = useTranslation();
  const shell = useShell((shell) => ({
    tabs: shell.tabs.list,
    showTool: shell.split.showTool,
    hosts: shell.hosts.list,
  }));
  const all = useHostActions();
  const host = tab.host;
  if (!host) return null;
  const actions = hostActionsFor(all, host);
  // Same rule as the main tool row: a made up host has no host tools.
  const hostTab =
    tab.type === "host-overview" ||
    actions.some((a) => a.tabType === tab.type) ||
    shell.hosts.some((h) => h.id === host.id);
  if (!hostTab) return null;
  const hostTabs = shell.tabs.filter((open) => open.host?.id === host.id);
  const { tools } = hostToolLayout(actions, hostTabs);
  return (
    <div
      role="tablist"
      aria-label={t("splitScreen.paneTools", { index: paneIndex })}
      className="contents"
    >
      {tools.map((slot) => (
        <ToolTab
          key={slot.type}
          compact
          active={tab.type === slot.type}
          icon={slot.action ? <slot.action.icon /> : <DashboardIcon />}
          onClick={() =>
            shell.showTool(paneId, host, { type: slot.type }, slot.action)
          }
        >
          {slot.action ? t(slot.action.titleKey) : t("frame.overview")}
        </ToolTab>
      ))}
    </div>
  );
}
