import { formatDateTime } from "@/lib/format";
import { useTranslation } from "react-i18next";
import { CheckIcon, DownloadIcon } from "@/components/icons";
import { Button } from "@/components/button";
import { List, ListRow } from "@/components/list";
import { EmptyState } from "@/components/empty-state";
import { FakeSwitch, SectionCard } from "@/components/section-card";
import { PANEL } from "@/components/panel-layout";
import { PluginIconBox } from "./plugin-bits";
import { type PluginEntry } from "./plugin-model";
import { type PluginsManager } from "./use-plugins-manager";

import { kit } from "@/components/kit-looks";
export function UpdatesSection({
  plugins,
  manager,
  onOpen,
}: {
  plugins: PluginEntry[];
  manager: PluginsManager;
  onOpen: (id: string) => void;
}) {
  const { t } = useTranslation();
  const pinned = plugins.filter((p) => p.pinnedVersion);
  const open = plugins.filter((p) => !p.pinnedVersion);
  const gated = open.filter((p) => p.addedCapabilities.length > 0);
  const plain = open.filter((p) => p.addedCapabilities.length === 0);

  if (plugins.length === 0) {
    return (
      <div className={PANEL.body}>
        <EmptyState
          icon={CheckIcon}
          title={t("plugins.manager.upToDate")}
          hint={
            manager.lastCheckedAt
              ? t("plugins.manager.lastChecked", {
                  time: formatDateTime(manager.lastCheckedAt),
                })
              : undefined
          }
        />
      </div>
    );
  }

  return (
    <div className={`flex flex-col ${PANEL.gap} ${PANEL.body}`}>
      <SectionCard
        title={t("plugins.manager.tabs.updates")}
        icon={<DownloadIcon />}
        actions={
          plain.length > 0 ? (
            <Button
              variant="outline"
              size="xs"
              className={`gap-1 text-link hover:text-link dark:bg-transparent ${kit.pickedColor} ${kit.hoverSelected}`}
              disabled={manager.busy.size > 0 || manager.managedByServer}
              onClick={() => void manager.updateAll()}
            >
              <DownloadIcon className="size-icon" />
              {t("plugins.manager.updateAll")}
            </Button>
          ) : undefined
        }
      >
        {plain.length > 0 && (
          <p className="text-small text-fg-dim">
            {t("plugins.manager.updatesReady", { count: plain.length })}
            {gated.length > 0 &&
              ` ${t("plugins.manager.updatesNeedReview", { count: gated.length })}`}
          </p>
        )}
        <List separated>
          {[...gated, ...plain, ...pinned].map((p) => (
            <UpdateRow
              key={p.id}
              plugin={p}
              manager={manager}
              onOpen={() => onOpen(p.id)}
            />
          ))}
        </List>
      </SectionCard>
    </div>
  );
}

export function UpdateRow({
  plugin,
  manager,
  onOpen,
}: {
  plugin: PluginEntry;
  manager: PluginsManager;
  onOpen: () => void;
}) {
  const { t } = useTranslation();
  const gated = plugin.addedCapabilities.length > 0;
  const busy = manager.busy.has(plugin.id) || manager.busy.has("*");
  const notes = plugin.versions.find((v) => v.version === plugin.latestVersion);
  const note = plugin.pinnedVersion
    ? t("plugins.manager.pinnedTo", { version: plugin.pinnedVersion })
    : gated
      ? t("plugins.manager.updateAsksMore")
      : null;

  return (
    <ListRow
      boxed
      icon={<PluginIconBox name={plugin.icon} size="row" />}
      title={plugin.name}
      detail={
        note
          ? `${t("plugins.manager.versionChange", {
              from: plugin.version,
              to: plugin.latestVersion,
            })} | ${note}`
          : t("plugins.manager.versionChange", {
              from: plugin.version,
              to: plugin.latestVersion,
            })
      }
      onSelect={onOpen}
      end={
        <>
          {notes?.releaseNotesUrl && (
            <a
              href={notes.releaseNotesUrl}
              target="_blank"
              rel="noreferrer"
              className="text-small text-fg-dim hover:text-link"
            >
              {t("plugins.manager.releaseNotes")}
            </a>
          )}
          <label className="flex items-center gap-1 ps-2">
            <span className="text-small text-fg-dim">
              {t("plugins.manager.auto")}
            </span>
            <FakeSwitch
              checked={plugin.autoUpdate}
              disabled={
                busy || manager.managedByServer || !!plugin.pinnedVersion
              }
              onChange={(v) =>
                void manager.setOptions(plugin, { autoUpdate: v })
              }
            />
          </label>
        </>
      }
      actions={
        !plugin.pinnedVersion ? (
          <Button
            variant="outline"
            size="xs"
            disabled={busy || manager.managedByServer}
            onClick={() => void manager.requestUpdate(plugin)}
            className={`ms-2 text-link hover:text-link dark:bg-transparent ${kit.pickedColor} ${kit.hoverSelected}`}
          >
            {gated ? t("plugins.manager.review") : t("plugins.manager.update")}
          </Button>
        ) : undefined
      }
    />
  );
}
