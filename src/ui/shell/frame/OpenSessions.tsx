import { useMemo } from "react";
import { useTranslation } from "@/app-api";
import { IconButton } from "@/components/button";
import { ColorMark } from "@/components/color-mark";
import { NavRow, RowEndButton } from "@/components/frame-kit";
import { Pane } from "@/components/pane";
import {
  ChevronDownIcon,
  ChevronRightIcon,
  StackIcon,
  XIcon,
} from "@/components/icons";
import { useHostColor } from "@/sidebar/host-colors";
import type { Tab } from "@/types/ui-types";
import { useShellController } from "../controller/ShellControllerProvider";
import { groupNames, setGroupFolded, useFoldedGroups } from "../tab-groups";
import { tabIcon } from "../tabUtils";
import { frontTab } from "./open-page";
import { sessionTabs } from "./tab-places";

/** Open tabs no other row stands for, and grouped ones, with no tab bar. */
export function useOpenSessions(show: boolean): Tab[] {
  const { tabs, hosts } = useShellController();
  return useMemo(() => {
    if (!show || hosts.loading) return [];
    const saved = new Set(hosts.list.map((host) => String(host.id)));
    const alone = new Set(
      sessionTabs(tabs.list, (id) => saved.has(id), tabs.activeId),
    );
    return tabs.list.filter(
      (tab) => !tab.parentSplitTabId && (tab.group || alone.has(tab)),
    );
  }, [show, hosts.loading, hosts.list, tabs.list, tabs.activeId]);
}

function SessionIcon({ tab }: { tab: Tab }) {
  const color = useHostColor(tab.host?.id);
  return (
    <>
      <ColorMark color={color} />
      {tabIcon(tab.type)}
    </>
  );
}

/**
 * Local terminals, quick connect sessions and other sessions no host row
 * stands for, then each tab group, above the host tree.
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
  const folded = useFoldedGroups();
  const front = frontTab(tabs.list, tabs.activeId);
  if (!sessions.length) return null;
  const open = (tab: Tab) => {
    tabs.setActive(tab.id);
    onNavigate?.();
  };
  const row = (tab: Tab) => {
    const label = tab.customLabel ?? tab.label;
    if (compact)
      return (
        <IconButton key={tab.id} label={label} onClick={() => open(tab)}>
          {tabIcon(tab.type)}
        </IconButton>
      );
    return (
      <NavRow
        key={tab.id}
        icon={<SessionIcon tab={tab} />}
        label={label}
        title={label}
        depth={tab.group ? 1 : 0}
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
    );
  };
  const groups = groupNames(sessions).map((name) => {
    const members = sessions.filter((tab) => tab.group === name);
    const folds = folded.has(name);
    const toggle = () => setGroupFolded(name, !folds);
    const label = t("nav.groupTabs", { name, count: members.length });
    const Chevron = folds ? ChevronRightIcon : ChevronDownIcon;
    return (
      <div key={name} className="flex flex-col">
        {compact ? (
          <IconButton label={label} aria-expanded={!folds} onClick={toggle}>
            <StackIcon />
          </IconButton>
        ) : (
          <NavRow
            icon={<Chevron />}
            label={name}
            title={label}
            aria-label={label}
            aria-expanded={!folds}
            onClick={toggle}
          />
        )}
        {!folds && members.map(row)}
      </div>
    );
  });
  const rows = [...sessions.filter((tab) => !tab.group).map(row), ...groups];
  if (compact) return rows;
  return (
    <Pane
      area="frame"
      edge="top"
      data-testid="open-sessions"
      aria-label={t("frame.openSessions")}
      role="group"
      className="max-h-2/5 shrink-0 overflow-y-auto"
    >
      {rows}
    </Pane>
  );
}
