import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  getPluginData,
  type PluginDataSummary,
  type PluginProvenance,
} from "@/api/plugins-api";
import { Badge } from "@/components/badge";
import { Button } from "@/components/button";
import { Facts } from "@/components/facts";
import {
  BeakerIcon,
  BookIcon,
  BugIcon,
  DatabaseIcon,
  DownloadIcon,
  GearIcon,
  LightBulbIcon,
  LinkExternalIcon,
  PulseIcon,
  TrashIcon,
  UndoIcon,
} from "@/components/icons";
import { kit } from "@/components/kit-looks";
import { Facts as FactLine } from "@/components/panel-layout";
import {
  SectionCard,
  SectionColumns,
  SettingRow,
} from "@/components/section-card";
import { Select } from "@/components/select";
import { Switch } from "@/components/switch";
import { openDiagnostics } from "@/diagnostics/open-diagnostics";
import { formatBytes } from "@/lib/format";
import { cn } from "@/lib/utils";
import { hasSettingsPage } from "@/settings/settings-fields-util";
import { MaintenanceNotice } from "./adoption-bits";
import { openPluginSettings } from "./open-plugins";
import {
  BetaBadge,
  CapabilityRow,
  DownloadCount,
  SourceBadge,
  UnverifiedBadge,
} from "./plugin-bits";
import { Notice } from "./plugin-list";
import {
  betaFeedbackUrl,
  betaToTry,
  describeContributions,
  hasSourceBadge,
  orderByRisk,
  reportIssueUrl,
  requestFeatureUrl,
  safeExternalUrl,
  type PluginEntry,
} from "./plugin-model";
import { PluginReleaseNotes, PluginVideo } from "./PluginReleaseNotes";
import type { PluginsManager } from "./use-plugins-manager";

const isBusy = (plugin: PluginEntry, manager: PluginsManager) =>
  manager.busy.has(plugin.id) || manager.busy.has("*");

const hasFailed = (plugin: PluginEntry) =>
  plugin.status === "failed" || plugin.status === "blocked";

/** Install, update, on and off, uninstall: the buttons in the page's header. */
export function PluginDetailActions({
  plugin,
  manager,
  onUninstalled,
}: {
  plugin: PluginEntry;
  manager: PluginsManager;
  onUninstalled: () => void;
}) {
  const { t } = useTranslation();
  const off = isBusy(plugin, manager) || manager.managedByServer;
  const beta = betaToTry(plugin);
  const tryBeta = beta && (
    <Button disabled={off} onClick={() => void manager.tryBeta(plugin)}>
      <BeakerIcon />
      {t("plugins.manager.beta.try", { version: beta })}
    </Button>
  );

  if (!plugin.installed)
    return (
      <>
        {tryBeta}
        {plugin.unsupported ? (
          <span
            className="text-small text-fg-dim"
            title={t(
              plugin.needsTermix
                ? "plugins.manager.unsupportedHint"
                : "plugins.manager.outdatedHint",
            )}
          >
            {plugin.needsTermix
              ? t("plugins.manager.needsTermix", { range: plugin.needsTermix })
              : t("plugins.manager.unsupported")}
          </span>
        ) : (
          <Button
            variant="primary"
            disabled={off || !plugin.latestVersion}
            onClick={() => manager.requestInstall(plugin)}
          >
            <DownloadIcon />
            {t("plugins.manager.install")}
          </Button>
        )}
      </>
    );

  return (
    <>
      {plugin.offOnThisDevice && (
        <span className="text-small text-fg-dim">
          {t("plugins.manager.offOnThisDevice")}
        </span>
      )}
      {plugin.updateAvailable && !plugin.pinnedVersion && (
        <Button
          variant="primary"
          disabled={off}
          onClick={() => void manager.requestUpdate(plugin)}
        >
          <DownloadIcon />
          {t("plugins.manager.updateTo", { version: plugin.latestVersion })}
        </Button>
      )}
      {tryBeta}
      {hasFailed(plugin) && (
        <Button disabled={off} onClick={() => void manager.retry(plugin)}>
          <UndoIcon />
          {t("plugins.manager.restart")}
        </Button>
      )}
      <Button
        disabled={
          isBusy(plugin, manager) ||
          (plugin.managedByServer && !plugin.deviceToggle)
        }
        title={
          plugin.managedByServer && plugin.deviceToggle
            ? t("plugins.manager.deviceToggleHint")
            : undefined
        }
        onClick={() => void manager.toggle(plugin)}
      >
        {plugin.enabled
          ? plugin.managedByServer
            ? t("plugins.manager.disableOnDevice")
            : t("plugins.manager.disable")
          : t("plugins.manager.enable")}
      </Button>
      <Button
        variant="danger"
        disabled={off}
        onClick={async () => {
          if (await manager.uninstall(plugin)) onUninstalled();
        }}
      >
        <TrashIcon />
        {t("plugins.manager.uninstall")}
      </Button>
    </>
  );
}

/** One plugin: what it is, what it may do, its versions and its data. */
export function PluginDetail({
  plugin,
  manager,
  actions,
}: {
  plugin: PluginEntry;
  manager: PluginsManager;
  /** The header's buttons, on a phone where they don't fit there. */
  actions?: React.ReactNode;
}) {
  const { t } = useTranslation();
  const off = isBusy(plugin, manager) || manager.managedByServer;
  const contributions = describeContributions(plugin.contributes);
  const version = plugin.version ?? plugin.latestVersion;

  return (
    <>
      <div className={`flex flex-col gap-1 px-3 py-2 ${kit.lineBottom}`}>
        <p>{plugin.description}</p>
        <FactLine wrap className="text-small text-fg-dim">
          {plugin.unverified && <UnverifiedBadge />}
          {hasSourceBadge(plugin.source) && (
            <SourceBadge
              source={plugin.source}
              registryName={plugin.registryName}
            />
          )}
          {plugin.isBeta && <BetaBadge />}
          {plugin.author && <span>{plugin.author}</span>}
          {version && <span>v{version}</span>}
          {plugin.category && <span>{plugin.category}</span>}
          {plugin.installed && plugin.provenance && (
            <ProvenanceFact provenance={plugin.provenance} />
          )}
          {plugin.pinnedVersion && (
            <span>
              {t("plugins.manager.pinnedTo", { version: plugin.pinnedVersion })}
            </span>
          )}
          {!!plugin.downloads && <DownloadCount count={plugin.downloads} />}
        </FactLine>
        {actions && (
          <div className="flex flex-wrap items-center gap-2 pt-1">
            {actions}
          </div>
        )}
      </div>

      {plugin.installed && hasFailed(plugin) && plugin.lastError && (
        <Notice tone="error">
          <span className="font-strong text-fg">
            {plugin.status === "blocked"
              ? t("plugins.manager.status.blocked")
              : t("plugins.manager.status.failed")}
          </span>
          <p className="break-words font-mono">{plugin.lastError}</p>
        </Notice>
      )}
      <MaintenanceNotice plugin={plugin} manager={manager} />
      {plugin.status === "server" && (
        <Notice tone="info">{t("plugins.manager.runsOnServerHint")}</Notice>
      )}

      <SectionColumns
        className="p-3"
        side={
          <>
            <VersionCard plugin={plugin} manager={manager} />
            {contributions.length > 0 && (
              <SectionCard title={t("plugins.manager.addsToTermix")}>
                <div className="flex flex-wrap gap-1">
                  {contributions.map((c) => (
                    <Badge key={c.kind}>
                      {t(`plugins.manager.contributes.${c.kind}`, {
                        count: c.count,
                      })}
                    </Badge>
                  ))}
                </div>
                <p className="text-small text-fg-dim">
                  {t("plugins.manager.addsToTermixHint")}
                </p>
              </SectionCard>
            )}
            <LinksCard plugin={plugin} />
          </>
        }
      >
        <PluginVideo videoId={plugin.videoId} name={plugin.name} />

        {plugin.features.length > 0 && (
          <SectionCard title={t("plugins.manager.features")}>
            <ul className="flex list-disc flex-col gap-1 ps-4">
              {plugin.features.map((feature) => (
                <li key={feature}>{feature}</li>
              ))}
            </ul>
          </SectionCard>
        )}

        <SectionCard
          title={t("plugins.manager.whatItCanDo")}
          bodyClassName="p-0 gap-0"
        >
          <div className={kit.linesBetween}>
            {orderByRisk(plugin.capabilities).map((capability) => (
              <CapabilityRow
                key={capability}
                capability={capability}
                showId
                className="px-3 py-2"
              />
            ))}
            {plugin.capabilities.length === 0 && (
              <p className="p-3 text-small text-fg-dim">
                {t("plugins.manager.consent.none")}
              </p>
            )}
          </div>
        </SectionCard>

        {plugin.env.length > 0 && (
          <SectionCard
            title={t("plugins.manager.envVars")}
            bodyClassName="p-0 gap-0"
          >
            <div className={kit.linesBetween}>
              {plugin.env.map((v) => (
                <div key={v.name} className="flex flex-col gap-1 px-3 py-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <code translate="no" className="font-mono">
                      {v.name}
                    </code>
                    {v.required && (
                      <Badge variant="accent">
                        {t("plugins.manager.envRequired")}
                      </Badge>
                    )}
                    {v.default !== undefined && (
                      <span className="font-mono text-small text-fg-dim">
                        {t("plugins.manager.envDefault", { value: v.default })}
                      </span>
                    )}
                  </div>
                  <span className="text-small text-fg-dim">
                    {v.description}
                  </span>
                </div>
              ))}
            </div>
          </SectionCard>
        )}

        <PluginReleaseNotes plugin={plugin} />

        {plugin.installed && (
          <DataCard
            plugin={plugin}
            disabled={off}
            onDelete={() => manager.removeData(plugin)}
          />
        )}
      </SectionColumns>
    </>
  );
}

/** Which version runs and how it updates. */
function VersionCard({
  plugin,
  manager,
}: {
  plugin: PluginEntry;
  manager: PluginsManager;
}) {
  const { t } = useTranslation();
  const off = isBusy(plugin, manager) || manager.managedByServer;
  const compatible = plugin.versions.filter((v) => v.compatible);
  // A local build can be a version the registry never listed.
  const startVersion =
    plugin.version && compatible.some((v) => v.version === plugin.version)
      ? plugin.version
      : (plugin.latestVersion ?? compatible[0]?.version ?? "");
  const [picked, setPicked] = useState<string>(startVersion);
  useEffect(() => {
    setPicked(startVersion);
  }, [startVersion]);

  const canPick = plugin.inRegistry && compatible.length > 0;
  if (!canPick && !plugin.installed) return null;
  return (
    <SectionCard
      title={
        plugin.installed
          ? t("plugins.manager.updates")
          : t("plugins.manager.version")
      }
    >
      {canPick && (
        <SettingRow
          label={t("plugins.manager.version")}
          description={
            plugin.installed
              ? t("plugins.manager.versionPickHintInstalled")
              : t("plugins.manager.versionPickHint")
          }
        >
          <Select
            aria-label={t("plugins.manager.version")}
            value={picked}
            onValueChange={setPicked}
            className="min-w-0 flex-1"
            options={compatible.map((v) => ({
              value: v.version,
              label:
                v.version === plugin.latestVersion
                  ? t("plugins.manager.latestVersion", { version: v.version })
                  : v.prerelease
                    ? t("plugins.manager.beta.versionLabel", {
                        version: v.version,
                      })
                    : v.version,
            }))}
          />
          <Button
            disabled={off || !picked || picked === plugin.version}
            onClick={() =>
              plugin.installed
                ? void manager.requestUpdate(plugin, picked)
                : manager.requestInstall(plugin, picked)
            }
          >
            {plugin.installed
              ? t("plugins.manager.switchVersion")
              : t("plugins.manager.install")}
          </Button>
        </SettingRow>
      )}
      {plugin.installed && (
        <>
          <SettingRow
            label={t("plugins.manager.autoUpdate")}
            description={t("plugins.manager.autoUpdateHint")}
          >
            <Switch
              aria-label={t("plugins.manager.autoUpdate")}
              checked={plugin.autoUpdate}
              disabled={off || !!plugin.pinnedVersion}
              onCheckedChange={(v) =>
                void manager.setOptions(plugin, { autoUpdate: v })
              }
            />
          </SettingRow>
          <SettingRow
            label={t("plugins.manager.beta.channel")}
            description={
              plugin.channel === "stable" && plugin.isBeta
                ? t("plugins.manager.beta.waitingForStable", {
                    version: plugin.version,
                  })
                : t("plugins.manager.beta.channelHint")
            }
          >
            <Switch
              aria-label={t("plugins.manager.beta.channel")}
              checked={plugin.channel === "beta"}
              disabled={off}
              onCheckedChange={(v) =>
                void (v ? manager.tryBeta(plugin) : manager.leaveBeta(plugin))
              }
            />
          </SettingRow>
          <SettingRow
            label={t("plugins.manager.pin")}
            description={t("plugins.manager.pinHint", {
              version: plugin.version,
            })}
          >
            <Switch
              aria-label={t("plugins.manager.pin")}
              checked={!!plugin.pinnedVersion}
              disabled={off}
              onCheckedChange={(v) =>
                void manager.setOptions(plugin, { pinned: v })
              }
            />
          </SettingRow>
        </>
      )}
    </SectionCard>
  );
}

interface PluginLink {
  id: string;
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  /** Opens in a new tab. Leave out for a place in Termix. */
  href?: string;
  onClick?: () => void;
}

/** Settings, docs, reports and the repository, one row each. */
function LinksCard({ plugin }: { plugin: PluginEntry }) {
  const { t } = useTranslation();
  const appVersion = import.meta.env.VITE_APP_VERSION || undefined;
  const links: PluginLink[] = [];
  const add = (
    id: string,
    icon: PluginLink["icon"],
    href: string | null | undefined,
    label: string,
  ) => {
    if (href) links.push({ id, icon, href, label });
  };

  // Only people who can manage plugins get here, and they see admin settings
  if (
    plugin.installed &&
    hasSettingsPage(
      {
        enabled: plugin.enabled,
        state: plugin.status === "running" ? "active" : "stopped",
        contributes: plugin.contributes,
      },
      true,
    )
  )
    links.push({
      id: "settings",
      icon: GearIcon,
      label: t("plugins.manager.openSettings"),
      onClick: () => openPluginSettings(plugin.id),
    });
  add(
    "docs",
    BookIcon,
    safeExternalUrl(plugin.docs),
    t("plugins.manager.documentation"),
  );
  if (plugin.installed)
    links.push({
      id: "report",
      icon: PulseIcon,
      label: t("diagnostics.makeReport"),
      onClick: () => openDiagnostics({ pluginId: plugin.id }),
    });
  add(
    "issue",
    BugIcon,
    reportIssueUrl(plugin, appVersion),
    plugin.source === "official" ||
      plugin.source === "bundled" ||
      !plugin.author
      ? t("plugins.manager.reportIssue")
      : t("plugins.manager.reportTo", { author: plugin.author }),
  );
  add(
    "feedback",
    BeakerIcon,
    plugin.isBeta ? betaFeedbackUrl(plugin, appVersion) : null,
    t("plugins.manager.beta.sendFeedback"),
  );
  add(
    "feature",
    LightBulbIcon,
    requestFeatureUrl(plugin),
    t("plugins.manager.requestFeature"),
  );
  const repository = safeExternalUrl(plugin.repository);
  add(
    "repository",
    LinkExternalIcon,
    repository,
    repository?.replace(/^https?:\/\//, "") ?? "",
  );
  if (links.length === 0) return null;

  const row = cn(
    "flex min-h-row w-full items-center gap-2 px-3 text-start",
    kit.hover,
  );
  return (
    <SectionCard title={t("plugins.manager.links")} bodyClassName="p-0 gap-0">
      <div className={kit.linesBetween}>
        {links.map(({ id, icon: Icon, label, href, onClick }) => {
          const body = (
            <>
              <Icon className="size-icon shrink-0 text-fg-dim" />
              <span className="min-w-0 truncate">{label}</span>
            </>
          );
          return href ? (
            <a
              key={id}
              href={href}
              target="_blank"
              rel="noreferrer"
              className={row}
            >
              {body}
            </a>
          ) : (
            <button key={id} type="button" onClick={onClick} className={row}>
              {body}
            </button>
          );
        })}
      </div>
    </SectionCard>
  );
}

function DataCard({
  plugin,
  disabled,
  onDelete,
}: {
  plugin: PluginEntry;
  disabled: boolean;
  onDelete: () => Promise<boolean>;
}) {
  const { t } = useTranslation();
  const [data, setData] = useState<PluginDataSummary | null>(null);
  const [error, setError] = useState(false);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setError(false);
    getPluginData(plugin.id)
      .then((summary) => {
        if (!cancelled) setData(summary);
      })
      .catch(() => {
        if (!cancelled) setError(true);
      });
    return () => {
      cancelled = true;
    };
  }, [plugin.id, plugin.version, version]);

  const settings = data
    ? data.settings.admin + data.settings.user + data.settings.host
    : 0;
  const rows = data?.tables.reduce((sum, table) => sum + (table.rows ?? 0), 0);

  return (
    <SectionCard
      title={t("plugins.manager.data.title")}
      icon={<DatabaseIcon />}
      bodyClassName="p-0 gap-0"
      actions={
        <Button
          variant="ghost"
          disabled={disabled}
          onClick={async () => {
            if (await onDelete()) setVersion((v) => v + 1);
          }}
        >
          <TrashIcon />
          {t("plugins.manager.data.delete")}
        </Button>
      }
    >
      {error || !data ? (
        <p className="p-3 text-small text-fg-dim">
          {error
            ? t("plugins.manager.data.loadFailed")
            : t("plugins.manager.loading")}
        </p>
      ) : (
        <Facts
          facts={[
            {
              label: t("plugins.manager.data.tables"),
              value: `${data.tables.length} (${t("plugins.manager.data.rows", { count: rows ?? 0 })})`,
            },
            ...data.tables.map((table) => ({
              key: `table:${table.name}`,
              label: <span title={table.name}>{table.name}</span>,
              value:
                table.rows === null
                  ? "-"
                  : t("plugins.manager.data.rows", { count: table.rows }),
            })),
            {
              label: t("plugins.manager.data.kv"),
              value: `${data.kvKeys}`,
            },
            {
              label: t("plugins.manager.data.settings"),
              value: `${settings} (${t("plugins.manager.data.secrets", { count: data.settings.secret })})`,
            },
            {
              label: t("plugins.manager.data.files"),
              value: formatBytes(data.filesBytes),
            },
          ]}
        />
      )}
    </SectionCard>
  );
}

/** Which workflow run built the installed file, as checked at download. */
function ProvenanceFact({ provenance }: { provenance: PluginProvenance }) {
  const { t } = useTranslation();
  if (provenance.status !== "verified") {
    return (
      <span title={t("plugins.manager.provenance.uncheckedHint")}>
        {t("plugins.manager.provenance.unchecked")}
      </span>
    );
  }
  const href = safeExternalUrl(provenance.runUrl ?? provenance.bundleUrl);
  if (!href) {
    return (
      <span title={t("plugins.manager.provenance.verifiedHint")}>
        {t("plugins.manager.provenance.verified")}
      </span>
    );
  }
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      title={t("plugins.manager.provenance.verifiedHint")}
      className="hover:text-fg hover:underline"
    >
      {t("plugins.manager.provenance.verified")}
    </a>
  );
}
