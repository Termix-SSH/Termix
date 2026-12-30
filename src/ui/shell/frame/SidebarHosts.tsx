import { memo, useState } from "react";
import { useTranslation } from "@/app-api";
import {
  ContextMenu,
  ContextMenuTrigger,
  ContextMenuContent,
  ContextMenuItem,
} from "@/components/context-menu";
import { SurfaceScope } from "@/components/surface/surface-scope";
import { HostsPanel } from "@/sidebar/HostsPanel";
import { useHostPolicy } from "@/hosts/use-host-policy";
import { useShell } from "@/shell/controller/shell-context";

/** The host tree and its right click menu. Memoized: it is the big part. */
export const SidebarHosts = memo(function SidebarHosts({
  query,
  onNavigate,
}: {
  query: string;
  onNavigate: () => void;
}) {
  const { t } = useTranslation();
  const shell = useShell((shell) => ({
    hosts: shell.hosts,
    connectHost: shell.tabs.connectHost,
    callbacks: shell.callbacks,
    isMobile: shell.isMobile,
    setSidebarOpen: shell.regions.left.setOpen,
  }));
  const policy = useHostPolicy();
  const [folder, setFolder] = useState<string>();
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          className="relative flex min-h-0 flex-1 flex-col"
          onContextMenu={(e) =>
            setFolder(
              (e.target as Element).closest<HTMLElement>("[data-folder-path]")
                ?.dataset.folderPath,
            )
          }
        >
          <SurfaceScope kind="panel" className="min-h-0 flex-1 overflow-hidden">
            <HostsPanel
              query={query}
              onOpenTab={(host, type, options) => {
                shell.connectHost(host, type, options);
                onNavigate();
              }}
              onCloseSidebar={() => {
                if (!shell.isMobile) shell.setSidebarOpen(false);
              }}
              onEditHost={(host) => {
                shell.hosts.edit(host);
                onNavigate();
              }}
              hostTree={shell.hosts.tree ?? undefined}
              loading={shell.hosts.loading}
              active
            />
          </SurfaceScope>
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent>
        {policy.manualCreate && (
          <ContextMenuItem
            onSelect={() => {
              shell.callbacks.openHostEditor?.({ folder });
              onNavigate();
            }}
          >
            {t("frame.addHost")}
          </ContextMenuItem>
        )}
        <ContextMenuItem
          onSelect={() =>
            window.dispatchEvent(
              new CustomEvent("hosts:create-folder", { detail: folder }),
            )
          }
        >
          {t("hosts.newFolder")}
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
});
