import { useState, useEffect } from "react";
import { toast } from "sonner";
import {
  CopyIcon as Copy,
  GearIcon as SlidersHorizontal,
  TerminalIcon as Terminal,
  TrashIcon as Trash2,
} from "@/components/icons";
import { getSessionHandle } from "../session-registry";
import { Pane } from "@/components/pane";
import { copyToClipboard } from "@/lib/clipboard";
import { Button } from "@/components/button";
import { EmptyState } from "@/components/empty-state";
import { Facts } from "@/components/panel-layout";
import { SearchBox } from "@/components/search-box";
import { ListRow, ListRowAction, PanelList } from "@/components/list-kit";
import { useConfirm } from "@/components/surface/surface-scope";
import {
  usePluginApi,
  useSettings,
  useTranslation,
  type PanelProps,
} from "@/app-api";
import {
  clearCommandHistory,
  deleteCommandFromHistory,
  getCommandHistory,
  hostSetting,
} from "../terminal-api";
import { useOpenSettingsPage, rowActionProps } from "../panel-settings";

/** Command history for the terminal the user is working in. */
export function HistoryPanel({ targetTab }: Pick<PanelProps, "targetTab">) {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const api = usePluginApi();
  const [search, setSearch] = useState("");
  const [commands, setCommands] = useState<string[]>([]);
  const openSettingsPage = useOpenSettingsPage();
  const settings = useSettings("user");
  const alwaysShowActions = settings.values.historyAlwaysShowActions === true;

  const activeTab = targetTab;
  const activeIsTerminal = !!activeTab;
  const hostId = activeTab?.host?.id ? parseInt(activeTab.host.id, 10) : null;
  const trackingEnabled = hostSetting(
    activeTab?.host,
    "enableCommandHistory",
    true,
  );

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

  if (activeIsTerminal && !trackingEnabled) {
    return (
      <EmptyState
        icon={Terminal}
        title={t("history.trackingDisabled")}
        hint={t("history.trackingDisabledHint")}
        className="flex-1"
      />
    );
  }

  if (!activeIsTerminal) {
    return (
      <EmptyState
        icon={Terminal}
        title={t("history.noTerminalSelected")}
        hint={t("history.noTerminalSelectedHint")}
        className="flex-1"
      />
    );
  }

  const filtered = search
    ? commands.filter((c) => c.toLowerCase().includes(search.toLowerCase()))
    : commands;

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

  return (
    <Pane className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 flex-col gap-1 px-3 py-2">
        <div className="flex items-center gap-2">
          <SearchBox
            value={search}
            onChange={setSearch}
            placeholder={t("history.searchPlaceholder")}
            className="min-w-0 flex-1"
          />
          <Button
            variant="outline"
            size="icon"
            title={t("history.clearAll")}
            aria-label={t("history.clearAll")}
            disabled={commands.length === 0}
            className="hover:text-error"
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
        </div>
        <Facts className="text-small text-fg-dim">
          <span className="flex items-center gap-1">
            <Terminal className="size-icon text-accent" />
            {activeTab.label}
          </span>
          <span>{t("history.commandCount", { count: filtered.length })}</span>
        </Facts>
      </div>
      <PanelList empty={<EmptyState title={t("history.noHistoryEntries")} />}>
        {filtered.map((cmd, i) => (
          <ListRow
            key={i}
            onClick={() => {
              const terminal = getSessionHandle(activeTab.id);
              terminal?.paste(cmd, { mirror: true });
              terminal?.focus();
            }}
            tone="muted"
            title={
              <span className="font-mono text-small font-normal">{cmd}</span>
            }
            {...rowActionProps(
              alwaysShowActions,
              <>
                <ListRowAction
                  label={t("common.copy")}
                  onClick={() => copyToClipboard(cmd)}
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
              </>,
            )}
          />
        ))}
      </PanelList>
    </Pane>
  );
}
