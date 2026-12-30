import { useTranslation } from "@/app-api";
import { IconButton } from "@/components/button";
import { closeRowProps } from "@/components/close-row";
import { ColorMark } from "@/components/color-mark";
import { CarefulMark } from "@/components/careful-mark";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger,
} from "@/components/context-menu";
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
import { useShell } from "@/shell/controller/shell-context";
import { groupNames, setGroupFolded, useFoldedGroups } from "../tab-groups";
import { tabIcon } from "../tabUtils";
import { frontTab } from "./open-page";
import { TabMenuItems } from "./TabMenu";
import { useLayout } from "../layout/use-layout";
import { hasTabCloseGuard } from "../tab-close-guards";

function SessionIcon({ tab }: { tab: Tab }) {
  const color = useHostColor(tab.host?.id);
  return (
    <>
      <ColorMark color={color} />
      {tabIcon(tab.type)}
      <CarefulMark host={tab.host} />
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
  const tabs = useShell((shell) => ({
    list: shell.tabs.list,
    activeId: shell.tabs.activeId,
    setActive: shell.tabs.setActive,
    close: shell.tabs.close,
  }));
  const folded = useFoldedGroups();
  const closeButton = useLayout().tabCloseButton;
  const front = frontTab(tabs.list, tabs.activeId);
  if (!sessions.length) return null;
  const open = (tab: Tab) => {
    tabs.setActive(tab.id);
    onNavigate?.();
  };
  const close = (tab: Tab) => {
    // On a phone the question shows in the page, so go there first.
    if (hasTabCloseGuard(tab.id)) onNavigate?.();
    void tabs.close(tab.id);
  };
  const row = (tab: Tab) => {
    const label = tab.customLabel ?? tab.label;
    return (
      <ContextMenu key={tab.id}>
        <ContextMenuTrigger asChild>
          {compact ? (
            <IconButton
              label={label}
              onClick={() => open(tab)}
              {...closeRowProps(() => close(tab))}
            >
              {tabIcon(tab.type)}
            </IconButton>
          ) : (
            <NavRow
              icon={<SessionIcon tab={tab} />}
              label={label}
              title={label}
              depth={tab.group ? 1 : 0}
              selected={front?.id === tab.id}
              onClick={() => open(tab)}
              {...closeRowProps(() => close(tab))}
              end={
                closeButton ? (
                  <RowEndButton
                    always
                    label={t("nav.close")}
                    onClick={() => close(tab)}
                  >
                    <XIcon />
                  </RowEndButton>
                ) : undefined
              }
            />
          )}
        </ContextMenuTrigger>
        <ContextMenuContent>
          <TabMenuItems tab={tab} menu="context" />
        </ContextMenuContent>
      </ContextMenu>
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
