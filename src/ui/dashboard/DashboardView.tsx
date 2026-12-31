import type { ShellApi, TabProps } from "@/app-api";
import {
  requestFromLegacyEvent,
  requestManage,
} from "@/manage/manage-requests";
import { type Host, type TabType } from "@/types/ui-types";
import { DashboardPage } from "./DashboardPage";

/** The Dashboard, wired to the shell's tab callbacks. */
export function DashboardView({
  isVisible,
  shell,
}: {
  isVisible: boolean;
  shell: ShellApi;
}) {
  return (
    <DashboardPage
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
