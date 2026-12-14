import type { ShellApi, TabProps } from "@/app-api";
import {
  requestFromLegacyEvent,
  requestManage,
} from "@/manage/manage-requests";
import { useShellController } from "@/shell/controller/ShellControllerProvider";
import { type Host, type TabType } from "@/types/ui-types";
import { DashboardTab } from "./dashboard/DashboardTab";
import { useEffect } from "react";
import { SettingsPage } from "@/settings/SettingsPage";

/** The Dashboard, wired to the shell's tab callbacks. */
export function DashboardView({
  isVisible,
  shell,
}: {
  isVisible: boolean;
  shell: ShellApi;
}) {
  return (
    <DashboardTab
      onOpenSingletonTab={(type: TabType, pendingEvent?: string) => {
        // "Add host" and friends become a request the shell routes.
        const request = pendingEvent
          ? requestFromLegacyEvent(pendingEvent)
          : null;
        if (request) requestManage(request);
        else shell.openSingletonTab(type);
      }}
      onOpenTab={(host: Host, type: TabType) =>
        shell.openTab(host as never, type)
      }
      isVisible={isVisible}
    />
  );
}

export function DashboardTabType({ isVisible, shell }: TabProps) {
  return <DashboardView isVisible={isVisible} shell={shell} />;
}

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
