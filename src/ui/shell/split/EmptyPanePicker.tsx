import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { KebabHorizontalIcon, SearchIcon, XIcon } from "@/components/icons";
import { Input } from "@/components/input";
import { Button } from "@/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/dropdown-menu";
import { tabIcon } from "@/shell/tabUtils";
import {
  hostActionsFor,
  useHostActions,
  type HostActionDef,
} from "@/sidebar/host-contributions";
import type { Host, Tab } from "@/types/ui-types";

import { kit } from "@/components/kit-looks";
/** Hosts listed before a search narrows them down. */
const HOST_LIMIT = 60;
/** Tool icons shown on a host row; the rest sit in its More menu. */
const INLINE_ACTIONS = 6;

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
  const button = (
    <button
      type="button"
      title={title}
      aria-label={`${host.name}: ${title}`}
      className={`flex size-6 shrink-0 items-center justify-center text-fg-dim hover:text-accent ${kit.hoverSelected}`}
      onClick={items.length > 1 ? undefined : () => onPick({ action })}
    >
      <Icon className="size-icon" />
    </button>
  );
  if (items.length <= 1) return button;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{button}</DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-menu">
        {items.map((item) => (
          <DropdownMenuItem
            key={item.id}
            onSelect={() => onPick({ action, item })}
          >
            {item.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function HostActionRow({
  host,
  actions,
  onPick,
}: {
  host: Host;
  actions: HostActionDef[];
  onPick: (target: PickHostTarget) => void;
}) {
  const { t } = useTranslation();
  const fits = actions.length <= INLINE_ACTIONS;
  const shown = fits ? actions : actions.slice(0, INLINE_ACTIONS - 1);
  const rest = fits ? [] : actions.slice(INLINE_ACTIONS - 1);
  return (
    <div className="flex shrink-0 items-center">
      {shown.map((action) => (
        <HostActionButton
          key={action.id}
          host={host}
          action={action}
          onPick={onPick}
        />
      ))}
      {rest.length > 0 && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              title={t("common.moreActions")}
              aria-label={`${host.name}: ${t("common.moreActions")}`}
              className={`flex size-6 shrink-0 items-center justify-center text-fg-dim hover:text-accent ${kit.hoverSelected}`}
            >
              <KebabHorizontalIcon className="size-icon" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-menu">
            {rest.flatMap((action) => {
              const Icon = action.icon;
              const title = action.label?.(host) ?? t(action.titleKey);
              const items = action.items?.(host) ?? [];
              if (items.length <= 1) {
                return [
                  <DropdownMenuItem
                    key={action.id}
                    onSelect={() => onPick({ action })}
                  >
                    <Icon className="size-icon" />
                    {title}
                  </DropdownMenuItem>,
                ];
              }
              return items.map((item) => (
                <DropdownMenuItem
                  key={`${action.id}:${item.id}`}
                  onSelect={() => onPick({ action, item })}
                >
                  <Icon className="size-icon" />
                  {title}: {item.label}
                </DropdownMenuItem>
              ));
            })}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}

/**
 * What an empty pane shows: the tabs that could move in, new tabs to start,
 * and every host with the ways to open it. Picking anything fills this pane.
 */
export function EmptyPanePicker({
  paneIndex,
  freeTabs,
  hosts,
  newTabOptions,
  onPickTab,
  onPickHost,
  onOpenType,
  onClosePane,
}: {
  paneIndex: number;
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

  return (
    <div
      className={`flex size-full justify-center overflow-y-auto p-4 ${kit.content}`}
      data-split-empty-pane
    >
      <div className="flex w-full max-w-dialog flex-col gap-4 self-start">
        <div className="flex flex-col gap-1">
          <span className="text-normal font-strong text-fg">
            {t("splitScreen.emptyTitle")}
            <span className="ml-2 text-small font-normal text-fg-dim">
              {t("splitScreen.paneNumber", { index: paneIndex })}
            </span>
          </span>
          <span className="text-small text-fg-dim">
            {t("splitScreen.emptyHint")}
          </span>
        </div>

        <section className="flex flex-col gap-1">
          <span className="text-small font-strong text-fg-dim">
            {t("splitScreen.openTabs")}
          </span>
          {freeTabs.length === 0 ? (
            <span className="text-small text-fg-dim">
              {t("splitScreen.noOpenTabs")}
            </span>
          ) : (
            <div className={`flex flex-col ${kit.lineBox}`}>
              {freeTabs.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  className={`flex items-center gap-2 px-2 py-1 text-left text-small hover:text-accent ${kit.lineBottom} ${kit.noLineLast} ${kit.hoverSelected}`}
                  onClick={() => onPickTab(tab.id)}
                >
                  <span className="shrink-0 text-fg-dim">
                    {tabIcon(tab.type)}
                  </span>
                  <span className="truncate">{tab.label}</span>
                </button>
              ))}
            </div>
          )}
        </section>

        {newTabOptions.length > 0 && (
          <section className="flex flex-col gap-1">
            <span className="text-small font-strong text-fg-dim">
              {t("splitScreen.newSession")}
            </span>
            <div className="flex flex-wrap gap-1">
              {newTabOptions.map((option) => {
                const Icon = option.icon;
                return (
                  <button
                    key={option.type}
                    type="button"
                    className={`flex items-center gap-1 px-2 py-1 text-small hover:text-accent ${kit.lineBox} ${kit.hoverSelected} ${kit.hoverPicked}`}
                    onClick={() => onOpenType(option.type)}
                  >
                    {Icon && <Icon className="size-icon" />}
                    {option.label}
                  </button>
                );
              })}
            </div>
          </section>
        )}

        <section className="flex flex-col gap-1">
          <span className="text-small font-strong text-fg-dim">
            {t("splitScreen.hosts")}
          </span>
          <div className="relative">
            <SearchIcon className="pointer-events-none absolute left-2 top-1/2 size-icon -translate-y-1/2 text-fg-dim" />
            <Input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t("splitScreen.searchHosts")}
              aria-label={t("splitScreen.searchHosts")}
              className="h-control rounded-none pl-6 text-small"
            />
          </div>
          {shownHosts.length === 0 ? (
            <span className="text-small text-fg-dim">
              {t("splitScreen.noHosts")}
            </span>
          ) : (
            <div className={`flex flex-col ${kit.lineBox}`}>
              {shownHosts.map((host) => {
                const actions = hostActionsFor(allActions, host);
                const connect = actions
                  .filter((action) => action.kind === "connect")
                  .sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0));
                const open = actions.filter((action) => action.kind === "open");
                const primary = connect[0];
                return (
                  <div
                    key={host.id}
                    className={`flex items-center gap-2 px-2 py-1 ${kit.lineBottom} ${kit.noLineLast}`}
                  >
                    <button
                      type="button"
                      disabled={!primary}
                      className="flex min-w-0 flex-1 flex-col items-start text-left text-small enabled:hover:text-accent disabled:opacity-60"
                      onClick={() =>
                        primary && onPickHost(host, { action: primary })
                      }
                    >
                      <span className="w-full truncate font-strong">
                        {host.name}
                      </span>
                      <span className="w-full truncate text-small text-fg-dim">
                        {host.username ? `${host.username}@` : ""}
                        {host.ip}
                      </span>
                    </button>
                    <HostActionRow
                      host={host}
                      actions={[...connect, ...open]}
                      onPick={(target) => onPickHost(host, target)}
                    />
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <Button
          variant="ghost"
          size="sm"
          className="self-start rounded-none text-small text-fg-dim"
          onClick={onClosePane}
        >
          <XIcon className="size-3" />
          {t("splitScreen.closePane")}
        </Button>
      </div>
    </div>
  );
}
