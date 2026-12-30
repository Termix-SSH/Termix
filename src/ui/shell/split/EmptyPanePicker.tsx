import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { SearchBox } from "@/components/search-box";
import {
  AppsIcon,
  PlusIcon,
  ServerIcon,
  StackIcon,
  XIcon,
} from "@/components/icons";
import { Button, IconButton } from "@/components/button";
import { Card } from "@/components/card";
import { List, ListRow } from "@/components/list";
import type { RowAction } from "@/components/row-actions";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/dropdown-menu";
import { kit } from "@/components/kit-looks";
import { address } from "@/hosts/host-columns";
import { HostLeadingIcon } from "@/sidebar/HostLeadingIcon";
import { tabIcon } from "@/shell/tabUtils";
import { getTabType } from "@/registry/tab-registry";
import {
  hostActionsFor,
  useHostActions,
  type HostActionDef,
} from "@/registry/host-contributions";
import type { Host, Tab } from "@/types/ui-types";
import { tabLabel } from "@/shell/split/tab-label";

/** Hosts listed before a search narrows them down. */
const HOST_LIMIT = 60;
/** Tool buttons shown on a host row; all of them sit in its menu too. */
const INLINE_ACTIONS = 4;

export interface NewTabOption {
  type: string;
  label: string;
  icon?: React.ComponentType<{ className?: string }>;
}

export type PickHostTarget =
  | { action: HostActionDef }
  | { action: HostActionDef; item: { id: string; label: string } };

function HostActionButton({
  host,
  action,
  onPick,
}: {
  host: Host;
  action: HostActionDef;
  onPick: (target: PickHostTarget) => void;
}) {
  const { t } = useTranslation();
  const Icon = action.icon;
  const title = action.label?.(host) ?? t(action.titleKey);
  const items = action.items?.(host) ?? [];
  if (items.length <= 1) {
    return (
      <IconButton
        label={title}
        aria-label={`${host.name}: ${title}`}
        onClick={() => onPick({ action })}
      >
        <Icon />
      </IconButton>
    );
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton label={title} aria-label={`${host.name}: ${title}`}>
          <Icon />
        </IconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-menu">
        {items.map((item) => (
          <DropdownMenuItem
            key={item.id}
            onSelect={() => onPick({ action, item })}
          >
            <Icon />
            {item.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Every way to open a host, for its row menu and right click menu. */
function hostMenu(
  host: Host,
  actions: HostActionDef[],
  title: (action: HostActionDef) => string,
  onPick: (target: PickHostTarget) => void,
): RowAction[] {
  return actions.flatMap((action) => {
    const Icon = action.icon;
    const items = action.items?.(host) ?? [];
    if (items.length <= 1) {
      return [
        {
          id: action.id,
          label: title(action),
          icon: <Icon />,
          onSelect: () => onPick({ action }),
        },
      ];
    }
    return items.map((item) => ({
      id: `${action.id}:${item.id}`,
      label: `${title(action)}: ${item.label}`,
      icon: <Icon />,
      onSelect: () => onPick({ action, item }),
    }));
  });
}

/**
 * What an empty pane shows: the tabs that could move in, new tabs to start,
 * and every host with the ways to open it. Picking anything fills this pane.
 */
export function EmptyPanePicker({
  freeTabs,
  hosts,
  newTabOptions,
  onPickTab,
  onPickHost,
  onOpenType,
  onClosePane,
}: {
  freeTabs: Tab[];
  hosts: Host[];
  newTabOptions: NewTabOption[];
  onPickTab: (tabId: string) => void;
  onPickHost: (host: Host, target: PickHostTarget) => void;
  onOpenType: (type: string) => void;
  onClosePane: () => void;
}) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const allActions = useHostActions();

  const shownHosts = useMemo(() => {
    const q = query.trim().toLowerCase();
    const matches = q
      ? hosts.filter((host) =>
          [host.name, host.ip, host.username, host.folder]
            .filter(Boolean)
            .some((field) => String(field).toLowerCase().includes(q)),
        )
      : hosts;
    return [...matches]
      .sort((a, b) => a.name.localeCompare(b.name))
      .slice(0, HOST_LIMIT);
  }, [hosts, query]);

  const actionTitle = (host: Host) => (action: HostActionDef) =>
    action.label?.(host) ?? t(action.titleKey);
  // Two tools of one host share its name, so the tool tells them apart.
  const toolName = (tab: Tab) => {
    const key = getTabType(tab.type)?.titleKey;
    return key ? t(key) : undefined;
  };
  const emptyText = (text: string) => (
    <p className="p-3 text-small text-fg-dim">{text}</p>
  );

  return (
    <div
      className={`@container flex size-full justify-center overflow-y-auto p-3 ${kit.content}`}
      data-split-empty-pane
    >
      <div className="flex w-full max-w-dialog flex-col gap-3 self-start">
        {/* The pane header above already names the pane. */}
        <div className="flex items-start gap-2">
          <p className="min-w-0 flex-1 text-small text-fg-dim">
            {t("splitScreen.emptyHint")}
          </p>
          <Button variant="ghost" onClick={onClosePane}>
            <XIcon />
            {t("splitScreen.closePane")}
          </Button>
        </div>

        <Card
          title={t("splitScreen.openTabs")}
          icon={<StackIcon />}
          flush
          scroll={false}
        >
          <List
            label={t("splitScreen.openTabs")}
            empty={emptyText(t("splitScreen.noOpenTabs"))}
          >
            {freeTabs.map((tab) => (
              <ListRow
                key={tab.id}
                icon={tabIcon(tab.type)}
                title={tabLabel(tab)}
                detail={tab.host ? toolName(tab) : undefined}
                onSelect={() => onPickTab(tab.id)}
              />
            ))}
          </List>
        </Card>

        {newTabOptions.length > 0 && (
          <Card
            title={t("splitScreen.newSession")}
            icon={<PlusIcon />}
            bodyClassName="flex-row flex-wrap gap-2"
            scroll={false}
          >
            {newTabOptions.map((option) => {
              const Icon = option.icon ?? AppsIcon;
              return (
                <Button
                  key={option.type}
                  onClick={() => onOpenType(option.type)}
                >
                  <Icon />
                  {option.label}
                </Button>
              );
            })}
          </Card>
        )}

        <Card
          title={t("splitScreen.hosts")}
          icon={<ServerIcon />}
          flush
          scroll={false}
        >
          <div className={`p-2 ${kit.lineBottom}`}>
            <SearchBox
              value={query}
              onChange={setQuery}
              placeholder={t("splitScreen.searchHosts")}
              aria-label={t("splitScreen.searchHosts")}
            />
          </div>
          <List
            label={t("splitScreen.hosts")}
            empty={emptyText(t("splitScreen.noHosts"))}
          >
            {shownHosts.map((host) => {
              const actions = hostActionsFor(allActions, host);
              const connect = actions
                .filter((action) => action.kind === "connect")
                .sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0));
              const open = actions.filter((action) => action.kind === "open");
              const all = [...connect, ...open];
              const primary = connect[0];
              const pick = (target: PickHostTarget) => onPickHost(host, target);
              return (
                <ListRow
                  key={host.id}
                  icon={
                    <HostLeadingIcon host={host} fallback={<ServerIcon />} />
                  }
                  title={host.name || address(host)}
                  detail={host.name ? address(host) : undefined}
                  onSelect={
                    primary ? () => pick({ action: primary }) : undefined
                  }
                  actions={all.slice(0, INLINE_ACTIONS).map((action) => (
                    // A narrow pane keeps the room for the name.
                    <span key={action.id} className="flex @max-xs:hidden">
                      <HostActionButton
                        host={host}
                        action={action}
                        onPick={pick}
                      />
                    </span>
                  ))}
                  menu={hostMenu(host, all, actionTitle(host), pick)}
                />
              );
            })}
          </List>
        </Card>
      </div>
    </div>
  );
}
