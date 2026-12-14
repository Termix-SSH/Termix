import { lazy, Suspense } from "react";
import { getTabType } from "../tab-registry";
import { type TabType } from "@/types/ui-types";
import { useShellController } from "../controller/ShellControllerProvider";
import { LoadingState } from "@/components/loading-state";
const QuickConnectPanel = lazy(() =>
  import("@/features/classic-layout/sidebar/QuickConnectPanel").then((m) => ({
    default: m.QuickConnectPanel,
  })),
);
const CredentialsPanel = lazy(() =>
  import("@/features/classic-layout/sidebar/CredentialsPanel").then((m) => ({
    default: m.CredentialsPanel,
  })),
);
const ConnectionsPanel = lazy(() =>
  import("@/features/classic-layout/sidebar/ConnectionsPanel").then((m) => ({
    default: m.ConnectionsPanel,
  })),
);

export function QuickConnectPage() {
  const { tabs } = useShellController();
  return (
    <Suspense fallback={<LoadingState />}>
      <QuickConnectPanel onConnect={(host, type) => tabs.open(host, type)} />
    </Suspense>
  );
}
/** The credentials list with its share and deploy actions, as a page. */
export function CredentialsPage() {
  return (
    <Suspense fallback={<LoadingState />}>
      <CredentialsPanel />
    </Suspense>
  );
}

export function ConnectionsPage() {
  const { tabs, hosts } = useShellController();
  return (
    <Suspense fallback={<LoadingState />}>
      <ConnectionsPanel
        tabs={tabs.list}
        activeTabId={tabs.activeId}
        allHosts={hosts.list}
        backgroundTabRecords={tabs.background}
        onSwitchToTab={(tabId) => {
          tabs.setActive(tabId);
        }}
        onCloseTab={tabs.close}
        onReopenTab={(record, restoredSessionId) => {
          const host = record.hostId
            ? hosts.list.find((h) => h.id === String(record.hostId))
            : undefined;
          if (!host && !getTabType(record.tabType)?.hostless) return;
          tabs.setBackground((prev) => prev.filter((r) => r.id !== record.id));
          if (host) {
            const effectiveSessionId =
              restoredSessionId ?? record.backendSessionId ?? null;
            tabs.open(host, record.tabType as TabType, {
              instanceId: record.id,
              restoredSessionId: effectiveSessionId,
              savedLabel: record.label,
            });
          } else {
            tabs.openSingleton(record.tabType as TabType);
          }
        }}
        onForgetBackground={(recordId) => {
          tabs.setBackground((prev) => prev.filter((r) => r.id !== recordId));
        }}
        onRenameTab={tabs.rename}
        onReorderTabs={tabs.setList}
      />
    </Suspense>
  );
}
