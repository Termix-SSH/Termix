import { useMemo } from "react";
import { useTranslation } from "@/app-api";
import { IconButton } from "@/components/button";
import { NavRow, RowEndButton } from "@/components/frame-kit";
import { Pane } from "@/components/pane";
import { XIcon } from "@/components/icons";
import type { Tab } from "@/types/ui-types";
import { useShellController } from "../controller/ShellControllerProvider";
import { tabIcon } from "../tabUtils";
import { frontTab } from "./open-page";
import { sessionTabs } from "./tab-places";

/** Open tabs no other row stands for, while the tab bar is off. */
export function useOpenSessions(show: boolean): Tab[] {
  const { tabs, hosts } = useShellController();
  return useMemo(() => {
    if (!show || hosts.loading) return [];
    const saved = new Set(hosts.list.map((host) => String(host.id)));
    return sessionTabs(tabs.list, (id) => saved.has(id), tabs.activeId);
  }, [show, hosts.loading, hosts.list, tabs.list, tabs.activeId]);
}

/**
 * Local terminals, quick connect sessions and other sessions no host row
 * stands for, each with a close button, above the host tree.
 */
export function OpenSessions({
  sessions,
  compact = false,
  onNavigate,
}: {
  sessions: Tab[];
  compact?: boolean;
  onNavigate?: () => void;
}) {
  const { t } = useTranslation();
  const { tabs } = useShellController();
  const front = frontTab(tabs.list, tabs.activeId);
  if (!sessions.length) return null;
  const open = (tab: Tab) => {
    tabs.setActive(tab.id);
    onNavigate?.();
  };
  if (compact)
    return sessions.map((tab) => (
      <IconButton
        key={tab.id}
        label={tab.customLabel ?? tab.label}
        onClick={() => open(tab)}
      >
        {tabIcon(tab.type)}
      </IconButton>
    ));
  return (
    <Pane
      area="frame"
      edge="top"
      data-testid="open-sessions"
      aria-label={t("frame.openSessions")}
      role="group"
      className="max-h-2/5 shrink-0 overflow-y-auto"
    >
      {sessions.map((tab) => (
        <NavRow
          key={tab.id}
          icon={tabIcon(tab.type)}
          label={tab.customLabel ?? tab.label}
          title={tab.customLabel ?? tab.label}
          selected={front?.id === tab.id}
          onClick={() => open(tab)}
          end={
            <RowEndButton
              always
              label={t("nav.close")}
              onClick={() => void tabs.close(tab.id)}
            >
              <XIcon />
            </RowEndButton>
          }
        />
      ))}
    </Pane>
  );
}
