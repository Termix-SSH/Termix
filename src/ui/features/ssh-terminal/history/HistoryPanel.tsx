import { useState } from "react";
import { toast } from "sonner";
import {
  CopyIcon,
  GearIcon,
  PasteIcon,
  TerminalIcon,
  TrashIcon,
} from "@/components/icons";
import { getSessionHandle } from "../session-registry";
import { looksLikeSecret } from "@/types/command-secrets";
import { copyToClipboard } from "@/lib/clipboard";
import { timeAgo } from "@/lib/format";
import { Button, IconButton } from "@/components/button";
import { EmptyState } from "@/components/empty-state";
import { PanelToolbar } from "@/components/panel-layout";
import { Pane } from "@/components/pane";
import { Select } from "@/components/select";
import { List, ListRow } from "@/components/list";
import { useConfirm } from "@/components/surface/surface-scope";
import {
  useHosts,
  usePluginApi,
  useTranslation,
  type PanelProps,
} from "@/app-api";
import {
  deleteCommandFromHistory,
  deleteMatchingHistory,
  hostSetting,
  type HistoryEntry,
} from "../terminal-api";
import { useOpenSettingsPage } from "@/lib/use-open-settings-page";
import { HistoryNotices } from "./HistoryNotices";
import { HISTORY_TIMES, useHistory, type HistoryTime } from "./use-history";

const ALL = "all";

/**
 * Command history. Beside a terminal it shows that terminal's host. As a page
 * it searches every host, and can be narrowed to one.
 */
export function HistoryPanel({
  targetTab,
  placement,
}: Pick<PanelProps, "targetTab"> & Partial<Pick<PanelProps, "placement">>) {
  const { t, language } = useTranslation();
  const confirm = useConfirm();
  const api = usePluginApi();
  const { hosts } = useHosts();
  const [search, setSearch] = useState("");
  const [picked, setPicked] = useState(ALL);
  const [time, setTime] = useState<HistoryTime>("any");
  const openSettingsPage = useOpenSettingsPage();

  const isPage = placement !== undefined;
  const beside = isPage ? undefined : targetTab?.host;
  const tracked = isPage || hostSetting(beside, "enableCommandHistory", true);
  const hostId = isPage
    ? picked === ALL
      ? undefined
      : Number(picked)
    : beside?.id
      ? Number(beside.id)
      : undefined;
  const history = useHistory({
    text: search,
    hostId,
    time,
    enabled: isPage || (hostId !== undefined && tracked),
  });
  const terminal = () =>
    targetTab ? getSessionHandle(targetTab.id) : undefined;
  const canInsert = terminal() !== undefined;

  const hostName = (id: number) => {
    const host = hosts.find((item) => Number(item.id) === id);
    return host ? host.name || host.ip : t("history.removedHost");
  };

  async function copy(command: string) {
    if (await copyToClipboard(command, { secret: looksLikeSecret(command) }))
      toast.success(t("common.copied"));
    else toast.error(t("common.copyFailed"));
  }

  function insert(command: string) {
    const target = terminal();
    if (!target) {
      void copy(command);
      return;
    }
    target.paste(command, { mirror: true });
    // The page covers the terminal it went to.
    if (isPage) {
      toast.success(t("history.insertedInto", { name: targetTab!.label }));
    } else target.focus();
  }

  async function remove(entry: HistoryEntry) {
    const ok = await confirm({
      title: t("history.deleteConfirm"),
      description: entry.command,
    });
    if (!ok) return;
    try {
      await deleteCommandFromHistory(api, entry.hostId, entry.command);
    } catch {
      toast.error(t("history.deleteFailed"));
    }
  }

  async function removeMatching() {
    const filter = history.filter();
    const everything = Object.keys(filter).length === 0;
    const count = history.total;
    const ok = await confirm({
      title: everything
        ? t("history.deleteAllTitle", { count })
        : t("history.deleteMatchingTitle", { count }),
      description: t("history.deleteMatchingHint"),
    });
    if (!ok) return;
    try {
      const deleted = await deleteMatchingHistory(api, filter);
      toast.success(t("history.deleted", { count: deleted }));
    } catch {
      toast.error(t("history.clearFailed"));
    }
  }

  const filters = (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      {isPage && (
        <Select
          aria-label={t("history.host")}
          value={picked}
          onValueChange={setPicked}
          className="w-list min-w-0 shrink"
          options={[
            { value: ALL, label: t("history.allHosts") },
            ...hosts
              .filter((host) => host.enableSsh !== false)
              .map((host) => ({ value: host.id, label: host.name || host.ip })),
          ]}
        />
      )}
      <Select
        aria-label={t("history.time")}
        value={time}
        onValueChange={(next) => setTime(next as HistoryTime)}
        className="w-list min-w-0 shrink"
        options={HISTORY_TIMES.map((value) => ({
          value,
          label: t(`history.times.${value}`),
        }))}
      />
    </div>
  );

  let empty: React.ReactNode = null;
  if (!isPage && !beside)
    empty = (
      <EmptyState
        icon={TerminalIcon}
        title={t("history.noTerminalSelected")}
        hint={t("history.noTerminalSelectedHint")}
      />
    );
  else if (!tracked)
    empty = (
      <EmptyState
        icon={TerminalIcon}
        title={t("history.trackingDisabled")}
        hint={t("history.trackingDisabledHint")}
      />
    );
  else if (history.status === "failed")
    empty = <EmptyState title={t("history.loadFailed")} />;
  else if (history.status === "ready")
    empty = (
      <EmptyState
        title={
          search || time !== "any"
            ? t("history.noMatches")
            : t("history.noHistoryEntries")
        }
      />
    );

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col">
      <PanelToolbar
        search={search}
        onSearchChange={setSearch}
        searchPlaceholder={t("history.searchPlaceholder")}
        below={filters}
      >
        <IconButton
          label={t("history.deleteMatching")}
          disabled={history.entries.length === 0}
          onClick={() => void removeMatching()}
        >
          <TrashIcon />
        </IconButton>
        <IconButton
          label={t("history.settingsTitle")}
          onClick={() => openSettingsPage("plugin:ssh-terminal")}
        >
          <GearIcon />
        </IconButton>
      </PanelToolbar>
      <HistoryNotices>
        <List fill label={t("history.title")} empty={empty}>
          {history.entries.map((entry) => (
            <ListRow
              key={entry.id}
              onSelect={() => insert(entry.command)}
              title={
                <span
                  className="font-mono text-small font-normal"
                  title={entry.command}
                >
                  {entry.command}
                </span>
              }
              end={
                <span className="text-small text-fg-dim">
                  {isPage && picked === ALL
                    ? `${hostName(entry.hostId)} | ${timeAgo(entry.executedAt, language, "narrow")}`
                    : timeAgo(entry.executedAt, language, "narrow")}
                </span>
              }
              menu={[
                ...(canInsert
                  ? [
                      {
                        id: "insert",
                        label: t("history.insert"),
                        icon: <PasteIcon />,
                        onSelect: () => insert(entry.command),
                      },
                    ]
                  : []),
                {
                  id: "copy",
                  label: t("common.copy"),
                  icon: <CopyIcon />,
                  onSelect: () => void copy(entry.command),
                },
                {
                  id: "delete",
                  label: t("common.delete"),
                  icon: <TrashIcon />,
                  danger: true,
                  separator: true,
                  onSelect: () => void remove(entry),
                },
              ]}
            />
          ))}
        </List>
      </HistoryNotices>
      {history.hasMore && history.entries.length > 0 && (
        <Pane edge="top" className="flex shrink-0 justify-center p-2">
          <Button onClick={() => void history.loadMore()}>
            {t("history.more")}
          </Button>
        </Pane>
      )}
    </div>
  );
}
