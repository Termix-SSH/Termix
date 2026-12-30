import { useShell } from "@/shell/controller/shell-context";
import { HostsPanel } from "@/sidebar/HostsPanel";
import type { ShellApi } from "@/app-api";
import { DashboardView } from "@/dashboard/DashboardView";

/**
 * The host list with its search, folders and actions, for other layouts to
 * place. It reads the shell itself, so it needs no props.
 */
export function HostTreeComponent() {
  const hosts = useShell((shell) => shell.hosts);
  const tabs = useShell((shell) => ({
    connectHost: shell.tabs.connectHost,
  }));
  return (
    <HostsPanel
      onOpenTab={(host, type, options) => tabs.connectHost(host, type, options)}
      onEditHost={hosts.edit}
      hostTree={hosts.tree ?? undefined}
      loading={hosts.loading}
    />
  );
}

/** The Dashboard, for other layouts to place. It needs no props. */
export function DashboardComponent() {
  const callbacks = useShell((shell) => shell.callbacks);
  return <DashboardView isVisible shell={callbacks as unknown as ShellApi} />;
}
