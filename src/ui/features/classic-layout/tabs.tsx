import type { TabProps } from "@/app-api";
import { useShellController } from "@/shell/controller/ShellControllerProvider";
import { useEffect } from "react";
import { SettingsPage } from "@/settings/SettingsPage";

/** A Manage tab saved before it was split up: opens All hosts instead. */
export function RetiredManageTab({ tab, shell }: TabProps) {
  useEffect(() => {
    shell.openSingletonTab("hosts");
    shell.closeTab(tab.id);
  }, [shell, tab.id]);
  return null;
}

/** The Settings tab. Which page opens comes from the tab's data. */
export function SettingsTabType({ tab }: TabProps) {
  const { settings } = useShellController();
  const data = tab.data;
  return (
    <SettingsPage
      {...settings}
      section={typeof data?.section === "string" ? data.section : undefined}
      sectionAt={
        typeof data?.revealAt === "number" || typeof data?.revealAt === "string"
          ? data.revealAt
          : undefined
      }
      reveal={
        typeof data?.reveal === "string"
          ? `${data.reveal}@${String(data.revealAt ?? "")}`
          : undefined
      }
    />
  );
}
