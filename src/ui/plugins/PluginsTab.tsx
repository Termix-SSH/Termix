import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button, IconButton } from "@/components/button";
import { DocsLink } from "@/components/docs-link";
import { RefreshIcon } from "@/components/spinner";
import { InlineView, SurfaceScope } from "@/components/surface/surface-scope";
import { useIsMobile } from "@/hooks/use-mobile";
import { usePermissions } from "@/hooks/use-permissions";
import { formatDateTime } from "@/lib/format";
import { PluginIcon } from "@/plugin-frame/frame-plugin-icon";
import { AfterUpdateSection } from "./AfterUpdate";
import { BrowseSection } from "./BrowseSection";
import { InstalledSection } from "./InstalledSection";
import { OPEN_PLUGINS_EVENT, takePendingPluginDetail } from "./open-plugins";
import { PluginConsentPrompt } from "./PluginConsentPrompt";
import { PluginDetail, PluginDetailActions } from "./PluginDetail";
import { Notice, PluginViews, TryAgain, type PluginsView } from "./plugin-list";
import { usePluginUpdateCheck } from "./plugin-memory";
import type { PluginEntry } from "./plugin-model";
import { RegistriesSection } from "./RegistriesSection";
import { useAfterUpdate } from "./use-after-update";
import { useCommunityWelcome } from "./use-community-welcome";
import { usePluginsManager, type PluginsManager } from "./use-plugins-manager";

interface PluginsTabProps {
  /** Settings few people change, under the registries. */
  advanced?: React.ReactNode;
  /** A new number shows them, when a settings search asks for one. */
  showAdvanced?: number;
}

export function PluginsTab(props: PluginsTabProps) {
  return (
    <SurfaceScope kind="tab" className="h-full min-h-0">
      <PluginsTabBody {...props} />
    </SurfaceScope>
  );
}

function PluginsTabBody({ advanced, showAdvanced }: PluginsTabProps) {
  const { t } = useTranslation();
  const mobile = useIsMobile();
  const manager = usePluginsManager();
  const [view, setView] = useState<PluginsView>("installed");
  const [detailId, setDetailId] = useState<string | null>(
    takePendingPluginDetail,
  );
  useEffect(() => {
    const show = (event: Event) => {
      const id = (event as CustomEvent<unknown>).detail;
      if (typeof id !== "string") return;
      takePendingPluginDetail();
      setView("installed");
      setDetailId(id);
    };
    window.addEventListener(OPEN_PLUGINS_EVENT, show);
    return () => window.removeEventListener(OPEN_PLUGINS_EVENT, show);
  }, []);
  useEffect(() => {
    if (showAdvanced === undefined) return;
    setDetailId(null);
    setView("registries");
  }, [showAdvanced]);

  const { isAdmin } = usePermissions();
  useCommunityWelcome(
    isAdmin && !manager.loading && !manager.managedByServer,
    manager.refresh,
  );
  const afterUpdate = useAfterUpdate(!manager.managedByServer);
  const installed = manager.plugins.filter((p) => p.installed);
  const detail = manager.plugins.find((p) => p.id === detailId) ?? null;

  const shared = {
    views: (
      <PluginViews
        value={view}
        onChange={setView}
        installed={installed.length}
        recovery={!!afterUpdate.view || view === "recovery"}
        failed={
          afterUpdate.view?.plugins.filter((p) => p.status === "failed")
            .length ?? 0
        }
      />
    ),
    tools: (
      <>
        <IconButton
          label={
            manager.lastCheckedAt
              ? `${t("plugins.manager.checkRegistry")} | ${t(
                  "plugins.manager.lastChecked",
                  { time: formatDateTime(manager.lastCheckedAt) },
                )}`
              : t("plugins.manager.checkRegistry")
          }
          disabled={manager.refreshing}
          onClick={() => void manager.refresh()}
        >
          <RefreshIcon busy={Boolean(manager.refreshing)} />
        </IconButton>
        <DocsLink core="plugins" />
      </>
    ),
    notices: <PluginNotices installed={installed} manager={manager} />,
  };

  return (
    <>
      {view === "installed" ? (
        <InstalledSection
          {...shared}
          afterUpdate={afterUpdate.view}
          plugins={installed}
          manager={manager}
          onOpen={setDetailId}
          onBrowse={() => setView("browse")}
        />
      ) : view === "browse" ? (
        <BrowseSection
          {...shared}
          plugins={manager.plugins.filter((p) => p.inRegistry)}
          manager={manager}
          onOpen={setDetailId}
        />
      ) : view === "registries" ? (
        <RegistriesSection {...shared} manager={manager} advanced={advanced} />
      ) : (
        <AfterUpdateSection
          views={shared.views}
          tools={shared.tools}
          view={afterUpdate.view}
          onChanged={async () => {
            await afterUpdate.reload();
            await manager.reload();
          }}
        />
      )}

      <InlineView
        open={!!detail}
        onOpenChange={(open) => !open && setDetailId(null)}
        title={detail?.name ?? ""}
        icon={<PluginIcon name={detail?.icon} />}
        actions={
          detail &&
          !mobile && (
            <PluginDetailActions
              plugin={detail}
              manager={manager}
              onUninstalled={() => setDetailId(null)}
            />
          )
        }
        bare
      >
        {detail && (
          <PluginDetail
            plugin={detail}
            manager={manager}
            actions={
              mobile && (
                <PluginDetailActions
                  plugin={detail}
                  manager={manager}
                  onUninstalled={() => setDetailId(null)}
                />
              )
            }
          />
        )}
      </InlineView>

      <PluginConsentPrompt
        request={manager.consent}
        onCancel={manager.cancelConsent}
        onConfirm={() => void manager.confirmConsent()}
      />
    </>
  );
}

/** What an admin should know before using the page, one row each. */
function PluginNotices({
  installed,
  manager,
}: {
  installed: PluginEntry[];
  manager: PluginsManager;
}) {
  const { t } = useTranslation();
  const updateCheck = usePluginUpdateCheck(!manager.managedByServer);
  const outdated = installed.filter((p) => p.isolation === "legacy");
  const fixable = outdated.filter((p) => p.updateAvailable && !p.pinnedVersion);
  // API 1 plugins already show on their own; this lists what the update adds.
  const blocked = (updateCheck?.blocked ?? []).filter(
    (plugin) => plugin.reason === "termix",
  );
  return (
    <>
      {manager.managedByServer && (
        <Notice tone="info">{t("plugins.manager.managedByServer")}</Notice>
      )}
      {manager.loadFailed && (
        <Notice action={<TryAgain onClick={manager.reload} />}>
          {t("plugins.manager.loadFailed")}
        </Notice>
      )}
      {outdated.length > 0 && (
        <Notice
          action={
            fixable.length > 0 &&
            !manager.managedByServer && (
              <Button
                onClick={() => manager.updateMany(fixable.map((p) => p.id))}
              >
                {t("plugins.manager.legacy.update", { count: fixable.length })}
              </Button>
            )
          }
        >
          {t("plugins.manager.legacy.notice", {
            count: outdated.length,
            names: outdated.map((plugin) => plugin.name).join(" | "),
          })}{" "}
          {t("plugins.manager.legacy.why")}{" "}
          <DocsLink core="pluginApi2">
            {t("plugins.manager.legacy.guide")}
          </DocsLink>
        </Notice>
      )}
      {updateCheck?.version && blocked.length > 0 && (
        <Notice>
          {t("plugins.manager.updateCheck.notice", {
            count: blocked.length,
            version: updateCheck.version,
            names: blocked
              .map((plugin) =>
                t("plugins.manager.updateCheck.needs", {
                  name: plugin.name,
                  range: plugin.needs,
                }),
              )
              .join(" | "),
          })}
        </Notice>
      )}
      {manager.registryError && (
        <Notice>
          {t("plugins.manager.registryUnreachable", {
            error: manager.registryError,
          })}
        </Notice>
      )}
    </>
  );
}
