import { CircleSlash } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/button";
import { LoadingState } from "@/components/loading-state";
import { usePermissions } from "@/hooks/use-permissions";
import { pluginName } from "@/lib/plugin-i18n";
import { OPEN_PLUGINS_EVENT, openPluginDetail } from "@/plugins/open-plugins";
import { usePluginStore } from "./plugin-store";
import { unregisteredViewStatus, type ViewKind } from "./view-ownership";

/**
 * Stands in for a tab, panel or card whose plugin is not running.
 *
 * A saved tab of a plugin that was switched off or removed must neither crash
 * the shell nor vanish without a word, so it renders this until the plugin is
 * back, at which point the real view takes over in place.
 */
export function PluginViewPlaceholder({
  kind,
  viewId,
  compact = false,
}: {
  kind: ViewKind;
  viewId: string;
  compact?: boolean;
}) {
  const { t } = useTranslation();
  // Subscribing re-renders this when plugin state changes.
  usePluginStore();
  const { has } = usePermissions();
  const { status, owner } = unregisteredViewStatus(kind, viewId);
  const name = owner ? pluginName(t, owner.summary) : viewId;

  if (status === "loading") {
    return (
      <LoadingState
        compact={compact}
        label={t("plugins.runtime.loading", { name })}
        className={compact ? undefined : "h-full w-full"}
      />
    );
  }

  const admin = has("admin.plugins.manage");
  const title =
    status === "outdated"
      ? t("plugins.runtime.needsUpdate", { name })
      : status === "failed"
        ? t("plugins.runtime.failed", { name })
        : owner
          ? t("plugins.runtime.needsPlugin", { name })
          : t("plugins.runtime.needsUnknownPlugin");
  const hint =
    status === "outdated"
      ? admin
        ? t("plugins.runtime.needsUpdateHint")
        : t("plugins.runtime.needsUpdateAskAdmin")
      : status === "failed"
        ? t("plugins.runtime.failedHint")
        : status === "disabled"
          ? t("plugins.runtime.disabledHint")
          : owner
            ? t("plugins.runtime.notOfferedHint")
            : t("plugins.runtime.missingHint");
  const showPage = status === "outdated" && admin && owner;

  return (
    <div
      data-testid="plugin-view-placeholder"
      data-status={status}
      data-plugin={owner?.summary.id}
      className={`flex h-full w-full flex-col items-center justify-center gap-2 text-center ${compact ? "p-3" : "p-6"}`}
    >
      <CircleSlash className="size-6 text-muted-foreground/40" />
      <span className="text-sm font-semibold text-muted-foreground">
        {title}
      </span>
      <span className="text-xs text-muted-foreground/70">{hint}</span>
      {showPage ? (
        <Button
          variant="outline"
          size="sm"
          className="mt-1"
          onClick={() => openPluginDetail(owner.summary.id)}
        >
          {t("plugins.runtime.openPage")}
        </Button>
      ) : (
        !compact &&
        status !== "failed" &&
        status !== "outdated" &&
        admin && (
          <Button
            variant="outline"
            size="sm"
            className="mt-1"
            onClick={() =>
              window.dispatchEvent(new CustomEvent(OPEN_PLUGINS_EVENT))
            }
          >
            {t("plugins.manager.browsePlugins")}
          </Button>
        )
      )}
    </div>
  );
}
