import { RefreshIcon } from "@/components/spinner";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  DownloadIcon,
  GlobeIcon,
  LibraryIcon,
  PlugIcon,
  HistoryIcon,
} from "@/components/icons";
import { Button } from "@/components/button";
import { EmptyState } from "@/components/empty-state";
import { TabStrip } from "@/components/tab-strip";
import {
  PanelShell,
  type GridSize,
  type PanelViewMode,
} from "@/components/panel-layout";
import { GRID_SIZES } from "@/components/panel-sizes";
import { PANEL } from "@/components/panel-sizes";
import { InlineView, SurfaceScope } from "@/components/surface/surface-scope";
import { RegistriesSection } from "./RegistriesSection";
import { usePermissions } from "@/hooks/use-permissions";
import { useCommunityWelcome } from "./use-community-welcome";
import { AfterUpdateSection } from "./AfterUpdate";
import { useAfterUpdate } from "@/plugins/use-after-update";
import { usePluginUpdateCheck } from "./plugin-memory";
import { PluginConsentPrompt } from "./PluginConsentPrompt";
import { PluginDetail } from "./PluginDetail";
import { OPEN_PLUGINS_EVENT, takePendingPluginDetail } from "./open-plugins";
import { usePluginsManager } from "./use-plugins-manager";
import { docsUrl } from "@/lib/docs";
import { DocsLink } from "@/components/docs-link";
import { LayoutControls, Notice } from "./plugin-list";
import { InstalledSection } from "./InstalledSection";
import { BrowseSection } from "./BrowseSection";
import { UpdatesSection } from "./UpdatesSection";
import { type Layout, useStoredChoice } from "./plugin-list-state";

type Section = "installed" | "browse" | "updates" | "registries" | "recovery";

export function PluginsTab({ advanced }: { advanced?: React.ReactNode } = {}) {
  return (
    <SurfaceScope kind="tab" className="h-full min-h-0">
      <PluginsTabBody advanced={advanced} />
    </SurfaceScope>
  );
}

function PluginsTabBody({ advanced }: { advanced?: React.ReactNode }) {
  const { t } = useTranslation();
  const manager = usePluginsManager();
  const [section, setSection] = useState<Section>("installed");
  const [query, setQuery] = useState("");
  const [detailId, setDetailId] = useState<string | null>(
    takePendingPluginDetail,
  );
  useEffect(() => {
    const show = (event: Event) => {
      const id = (event as CustomEvent<unknown>).detail;
      if (typeof id !== "string") return;
      takePendingPluginDetail();
      setSection("installed");
      setDetailId(id);
    };
    window.addEventListener(OPEN_PLUGINS_EVENT, show);
    return () => window.removeEventListener(OPEN_PLUGINS_EVENT, show);
  }, []);
  const [view, setView] = useStoredChoice<PanelViewMode>(
    "pluginsTab.view",
    ["grid", "list"],
    "list",
  );
  const [columns, setColumns] = useStoredChoice<GridSize>(
    "pluginsTab.columns",
    GRID_SIZES,
    "auto",
  );
  const layout: Layout = { view, columns };
  const layoutControls = (
    <LayoutControls layout={layout} onView={setView} onColumns={setColumns} />
  );

  const { isAdmin } = usePermissions();
  useCommunityWelcome(
    isAdmin && !manager.loading && !manager.managedByServer,
    manager.refresh,
  );
  const installed = manager.plugins.filter((p) => p.installed);
  const outdated = installed.filter((p) => p.isolation === "legacy");
  const outdatedFixable = outdated.filter(
    (p) => p.updateAvailable && !p.pinnedVersion,
  );
  const updateCheck = usePluginUpdateCheck(!manager.managedByServer);
  // API 1 plugins already show above; this lists what the update adds.
  const blockedByUpdate = (updateCheck?.blocked ?? []).filter(
    (plugin) => plugin.reason === "termix",
  );
  const available = manager.plugins.filter((p) => p.inRegistry);
  const updates = installed.filter((p) => p.updateAvailable);
  const running = installed.filter((p) => p.status === "running").length;
  const detail = manager.plugins.find((p) => p.id === detailId) ?? null;
  const afterUpdate = useAfterUpdate(!manager.managedByServer);

  const tabs = [
    {
      id: "installed",
      label: t("plugins.manager.tabs.installed"),
      icon: <PlugIcon className="size-3" />,
      count: installed.length,
    },
    {
      id: "browse",
      label: t("plugins.manager.tabs.browse"),
      icon: <GlobeIcon className="size-3" />,
    },
    {
      id: "updates",
      label: t("plugins.manager.tabs.updates"),
      icon: <DownloadIcon className="size-3" />,
      count: updates.filter((p) => !p.pinnedVersion).length || undefined,
    },
    {
      id: "registries",
      label: t("plugins.manager.tabs.registries"),
      icon: <LibraryIcon className="size-3" />,
    },
  ];

  if (afterUpdate.view || section === "recovery") {
    tabs.push({
      id: "recovery",
      label: t("plugins.manager.afterUpdate.title"),
      icon: <HistoryIcon className="size-3" />,
      count:
        afterUpdate.view?.plugins.filter((p) => p.status === "failed").length ||
        undefined,
    });
  }

  return (
    <>
      <PanelShell
        icon={<PlugIcon className="size-4" />}
        title={t("nav.plugins")}
        docs={docsUrl("plugins")}
        status={t("plugins.manager.status.summary", {
          installed: installed.length,
          running,
        })}
        scroll={false}
        actions={
          <Button
            variant="ghost"
            size="icon-sm"
            title={t("plugins.manager.checkRegistry")}
            aria-label={t("plugins.manager.checkRegistry")}
            disabled={manager.refreshing}
            onClick={() => void manager.refresh()}
            className="text-fg-dim"
          >
            <RefreshIcon
              busy={Boolean(manager.refreshing)}
              className="size-icon"
            />
          </Button>
        }
        tabs={
          <TabStrip
            tabs={tabs}
            activeTab={section}
            onTabChange={(id) => setSection(id as Section)}
          />
        }
      >
        <div className="flex min-h-0 flex-1 flex-col">
          {manager.managedByServer && (
            <Notice>{t("plugins.manager.managedByServer")}</Notice>
          )}
          {outdated.length > 0 && (
            <Notice>
              {t("plugins.manager.legacy.notice", {
                count: outdated.length,
                names: outdated.map((plugin) => plugin.name).join(" | "),
              })}{" "}
              {t("plugins.manager.legacy.why")}{" "}
              <DocsLink core="pluginApi2">
                {t("plugins.manager.legacy.guide")}
              </DocsLink>
              {outdatedFixable.length > 0 && !manager.managedByServer && (
                <>
                  {" "}
                  <button
                    type="button"
                    className="font-strong text-fg underline underline-offset-2"
                    onClick={() =>
                      manager.updateMany(outdatedFixable.map((p) => p.id))
                    }
                  >
                    {t("plugins.manager.legacy.update", {
                      count: outdatedFixable.length,
                    })}
                  </button>
                </>
              )}
            </Notice>
          )}
          {updateCheck?.version && blockedByUpdate.length > 0 && (
            <Notice>
              {t("plugins.manager.updateCheck.notice", {
                count: blockedByUpdate.length,
                version: updateCheck.version,
                names: blockedByUpdate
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
          {manager.loading ? (
            <div className={PANEL.body}>
              <EmptyState
                icon={PlugIcon}
                title={t("plugins.manager.loading")}
              />
            </div>
          ) : section === "installed" ? (
            <InstalledSection
              afterUpdate={afterUpdate.view}
              plugins={installed}
              manager={manager}
              query={query}
              onQuery={setQuery}
              onOpen={setDetailId}
              layout={layout}
              layoutControls={layoutControls}
            />
          ) : section === "browse" ? (
            <BrowseSection
              plugins={available}
              manager={manager}
              query={query}
              onQuery={setQuery}
              onOpen={setDetailId}
              layout={layout}
              layoutControls={layoutControls}
            />
          ) : (
            <div className="min-h-0 flex-1 overflow-y-auto thin-scrollbar">
              {section === "updates" ? (
                <UpdatesSection
                  plugins={updates}
                  manager={manager}
                  onOpen={setDetailId}
                />
              ) : section === "recovery" ? (
                afterUpdate.view ? (
                  <AfterUpdateSection
                    view={afterUpdate.view}
                    onChanged={async () => {
                      await afterUpdate.reload();
                      await manager.reload();
                    }}
                  />
                ) : (
                  <EmptyState title={t("plugins.manager.noneInstalled")} />
                )
              ) : (
                <RegistriesSection manager={manager} advanced={advanced} />
              )}
            </div>
          )}
        </div>
      </PanelShell>

      <InlineView
        open={!!detail}
        onOpenChange={(open) => !open && setDetailId(null)}
        title={detail?.name ?? ""}
        icon={<PlugIcon className="size-4" />}
        width="wide"
        bare
      >
        {detail && (
          <PluginDetail
            plugin={detail}
            manager={manager}
            onUninstalled={() => setDetailId(null)}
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
