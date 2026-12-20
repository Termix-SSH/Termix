import { useState, useEffect } from "react";
import { toast } from "sonner";
import {
  CopyIcon as Copy,
  GearIcon as SlidersHorizontal,
  TerminalIcon as Terminal,
  TrashIcon as Trash2,
} from "@/components/icons";
import { getSessionHandle } from "../session-registry";
import { copyToClipboard } from "@/lib/clipboard";
import { Button } from "@/components/button";
import { EmptyState } from "@/components/empty-state";
import { Facts, PanelToolbar } from "@/components/panel-layout";
import { Select } from "@/components/select";
import { List, ListRow, ListRowAction } from "@/components/list";
import { useConfirm } from "@/components/surface/surface-scope";
import {
  useHosts,
  usePluginApi,
  useTranslation,
  type PanelProps,
} from "@/app-api";
import {
  clearCommandHistory,
  deleteCommandFromHistory,
  getCommandHistory,
  hostSetting,
} from "../terminal-api";
import { useOpenSettingsPage } from "../panel-settings";

const FOLLOW = "";

/**
 * Command history. Beside a terminal it shows that terminal's host. As a page
 * it also has a host picker, so any host's history can be read.
 */
export function HistoryPanel({
  targetTab,
  placement,
}: Pick<PanelProps, "targetTab"> & Partial<Pick<PanelProps, "placement">>) {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const api = usePluginApi();
  const { hosts } = useHosts();
  const [search, setSearch] = useState("");
  const [commands, setCommands] = useState<string[]>([]);
  const [picked, setPicked] = useState(FOLLOW);
  const openSettingsPage = useOpenSettingsPage();

  const canPick = placement !== undefined;
  const sshHosts = hosts.filter((host) => host.enableSsh !== false);
  const pickedHost = picked
    ? sshHosts.find((host) => host.id === picked)
    : undefined;
  const host = pickedHost ?? targetTab?.host;
  const hostId = host?.id ? parseInt(host.id, 10) : null;
  const trackingEnabled = hostSetting(host, "enableCommandHistory", true);
  const terminalId =
    targetTab && targetTab.host?.id === host?.id ? targetTab.id : null;

  useEffect(() => {
    if (!hostId || !trackingEnabled) {
      setCommands([]);
      return;
    }
    // A slow answer for the last host must not replace this one's list.
    let cancelled = false;
    getCommandHistory(api, hostId)
      .then((list) => {
        if (!cancelled) setCommands(list);
      })
      .catch(() => {
        if (!cancelled) setCommands([]);
      });
    return () => {
      cancelled = true;
    };
  }, [api, hostId, trackingEnabled]);

  const filtered = search
    ? commands.filter((c) => c.toLowerCase().includes(search.toLowerCase()))
    : commands;

  async function copy(cmd: string) {
    if (await copyToClipboard(cmd)) toast.success(t("common.copied"));
    else toast.error(t("common.copyFailed"));
  }

  function use(cmd: string) {
    const terminal = terminalId ? getSessionHandle(terminalId) : undefined;
    if (!terminal) {
      void copy(cmd);
      return;
    }
    terminal.paste(cmd, { mirror: true });
    terminal.focus();
  }

  async function handleDelete(cmd: string) {
    if (!hostId) return;
    const ok = await confirm({
      title: t("history.deleteConfirm"),
      description: cmd,
    });
    if (!ok) return;
    try {
      await deleteCommandFromHistory(api, hostId, cmd);
      setCommands((prev) => prev.filter((c) => c !== cmd));
    } catch {
      toast.error(t("history.deleteFailed"));
    }
  }

  async function handleClearAll() {
    if (!hostId) return;
    const ok = await confirm({ title: t("history.clearAllConfirm") });
    if (!ok) return;
    try {
      await clearCommandHistory(api, hostId);
      setCommands([]);
    } catch {
      toast.error(t("history.clearFailed"));
    }
  }

  const picker = canPick ? (
    <Select
      aria-label={t("history.host")}
      value={picked || (targetTab?.host?.id ?? FOLLOW)}
      onValueChange={setPicked}
      className="w-list min-w-0 shrink"
      options={[
        ...(targetTab?.host
          ? []
          : [{ value: FOLLOW, label: t("history.pickHost") }]),
        ...sshHosts.map((option) => ({
          value: option.id,
          label: option.name || option.ip,
        })),
      ]}
    />
  ) : null;

  const facts = host ? (
    <Facts className="text-small text-fg-dim">
      {!canPick && (
        <span className="flex items-center gap-1">
          <Terminal className="size-icon text-accent" />
          {targetTab?.label}
        </span>
      )}
      {trackingEnabled && (
        <span>{t("history.commandCount", { count: filtered.length })}</span>
      )}
    </Facts>
  ) : null;

  let empty: React.ReactNode;
  if (!host)
    empty = (
      <EmptyState
        icon={Terminal}
        title={t(canPick ? "history.noHost" : "history.noTerminalSelected")}
        hint={t(
          canPick ? "history.noHostHint" : "history.noTerminalSelectedHint",
        )}
      />
    );
  else if (!trackingEnabled)
    empty = (
      <EmptyState
        icon={Terminal}
        title={t("history.trackingDisabled")}
        hint={t("history.trackingDisabledHint")}
      />
    );
  else empty = <EmptyState title={t("history.noHistoryEntries")} />;

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col">
      <PanelToolbar
        search={search}
        onSearchChange={setSearch}
        searchPlaceholder={t("history.searchPlaceholder")}
        below={
          picker || facts ? (
            <div className="flex min-w-0 items-center gap-3">
              {picker}
              {facts}
            </div>
          ) : undefined
        }
      >
        <Button
          variant="outline"
          size="icon"
          title={t("history.clearAll")}
          aria-label={t("history.clearAll")}
          disabled={!hostId || commands.length === 0}
          onClick={() => void handleClearAll()}
        >
          <Trash2 className="size-icon" />
        </Button>
        <Button
          variant="outline"
          size="icon"
          title={t("history.settingsTitle")}
          aria-label={t("history.settingsTitle")}
          onClick={() => openSettingsPage()}
        >
          <SlidersHorizontal className="size-icon" />
        </Button>
      </PanelToolbar>
      <List fill label={t("history.title")} empty={empty}>
        {filtered.map((cmd, i) => (
          <ListRow
            key={i}
            onClick={() => use(cmd)}
            tone="muted"
            title={
              <span className="font-mono text-small font-normal">{cmd}</span>
            }
            actions={
              <>
                <ListRowAction
                  label={t("common.copy")}
                  onClick={() => void copy(cmd)}
                >
                  <Copy />
                </ListRowAction>
                <ListRowAction
                  label={t("common.delete")}
                  tone="destructive"
                  onClick={() => handleDelete(cmd)}
                >
                  <Trash2 />
                </ListRowAction>
              </>
            }
          />
        ))}
      </List>
    </div>
  );
}
