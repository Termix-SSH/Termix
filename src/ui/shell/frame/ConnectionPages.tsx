import { lazy, Suspense, useEffect, useState } from "react";
import { useShell, useShellReader } from "@/shell/controller/shell-context";
import { setTypedAddress, useTypedAddress } from "@/lib/typed-address";
import { useReopenBackground } from "./use-connections";
import { LoadingState } from "@/components/loading-state";
import {
  finishConnectRequest,
  useConnectRequest,
} from "@/lib/connect-requests";
const QuickConnectPanel = lazy(() =>
  import("@/sidebar/QuickConnectPanel").then((m) => ({
    default: m.QuickConnectPanel,
  })),
);
const ConnectionsPanel = lazy(() =>
  import("@/sidebar/ConnectionsPanel").then((m) => ({
    default: m.ConnectionsPanel,
  })),
);

/** Counts requests and typed addresses, so each one gets a form of its own. */
const requestKeys = new WeakMap<object, number>();
let lastKey = 0;
function keyOf(request: object | null): number {
  if (!request) return 0;
  const key = requestKeys.get(request) ?? ++lastKey;
  requestKeys.set(request, key);
  return key;
}

export function QuickConnectPage() {
  const hosts = useShell((shell) => shell.hosts.list);
  const readShell = useShellReader();
  const request = useConnectRequest();
  const waiting = useTypedAddress();
  // Used once, so opening the page again later starts empty.
  const [typed, setTyped] = useState(waiting);
  useEffect(() => {
    if (!waiting) return;
    setTyped(waiting);
    setTypedAddress(null);
  }, [waiting]);
  return (
    <Suspense fallback={<LoadingState />}>
      <QuickConnectPanel
        key={keyOf(request ?? typed)}
        request={request ?? undefined}
        typed={typed ?? undefined}
        savedHosts={hosts}
        onConnect={(host, type) => readShell()?.tabs.open(host, type)}
        onRequestDone={(cancelled) => {
          if (!request || finishConnectRequest(request) || !cancelled) return;
          const tabs = readShell()?.tabs;
          const page = tabs?.list.find((tab) => tab.type === "quick-connect");
          if (page) void tabs?.close(page.id);
        }}
      />
    </Suspense>
  );
}
export function ConnectionsPage() {
  const hosts = useShell((shell) => shell.hosts.list);
  const tabs = useShell((shell) => ({
    list: shell.tabs.list,
    activeId: shell.tabs.activeId,
    background: shell.tabs.background,
    setActive: shell.tabs.setActive,
    setBackground: shell.tabs.setBackground,
    close: shell.tabs.close,
    rename: shell.tabs.rename,
    reorder: shell.tabs.reorder,
  }));
  const reopen = useReopenBackground();
  return (
    <Suspense fallback={<LoadingState />}>
      <ConnectionsPanel
        tabs={tabs.list}
        activeTabId={tabs.activeId}
        allHosts={hosts}
        backgroundTabRecords={tabs.background}
        onSwitchToTab={(tabId) => {
          tabs.setActive(tabId);
        }}
        onCloseTab={tabs.close}
        onReopenTab={reopen}
        onForgetBackground={(recordId) => {
          tabs.setBackground((prev) => prev.filter((r) => r.id !== recordId));
        }}
        onRenameTab={tabs.rename}
        onReorderTabs={tabs.reorder}
      />
    </Suspense>
  );
}
