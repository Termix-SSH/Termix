import { useTranslation } from "react-i18next";
import { Button } from "@/components/button";
import { AlertIcon, InfoIcon } from "@/components/icons";
import { kit } from "@/components/kit-looks";
import { ToolbarSelect } from "@/components/panel-layout";
import { StatusBadge } from "@/components/status";
import { ViewTabs } from "@/components/view-tabs";
import { useIsCompact } from "@/hooks/use-media-query";
import { useIsMobile } from "@/hooks/use-mobile";
import { PluginIcon } from "@/plugin-frame/frame-plugin-icon";
import { cn } from "@/lib/utils";
import { BetaBadge, SourceBadge, UnverifiedBadge } from "./plugin-bits";
import { type PluginEntry } from "./plugin-model";
import { usePluginStatusLabel } from "./use-plugin-status-label";

export type PluginsView = "installed" | "browse" | "registries" | "recovery";

/**
 * The views of the Plugins page. It starts every action row, so switching
 * views never moves it. A narrow window gets one select.
 */
export function PluginViews({
  value,
  onChange,
  installed,
  recovery,
  failed,
}: {
  value: PluginsView;
  onChange: (next: PluginsView) => void;
  installed: number;
  /** Shows "After the update". */
  recovery: boolean;
  /** Old plugins that could not come back. */
  failed: number;
}) {
  const { t } = useTranslation();
  const compact = useIsCompact();
  const tabs: Array<{ id: PluginsView; label: string; count?: number }> = [
    {
      id: "installed",
      label: t("plugins.manager.tabs.installed"),
      count: installed || undefined,
    },
    { id: "browse", label: t("plugins.manager.tabs.browse") },
    { id: "registries", label: t("plugins.manager.tabs.registries") },
  ];
  if (recovery)
    tabs.push({
      id: "recovery",
      label: t("plugins.manager.afterUpdate.title"),
      count: failed || undefined,
    });
  if (compact)
    return (
      <ToolbarSelect
        value={value}
        onChange={onChange}
        label={t("nav.plugins")}
        options={tabs.map((tab) => ({ value: tab.id, label: tab.label }))}
      />
    );
  return (
    <ViewTabs
      tabs={tabs}
      value={value}
      onChange={onChange}
      label={t("nav.plugins")}
    />
  );
}

/** One message row under the action row, edge to edge, with its line below. */
export function Notice({
  tone = "warn",
  action,
  children,
}: {
  tone?: "warn" | "error" | "info";
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  const Icon = tone === "info" ? InfoIcon : AlertIcon;
  return (
    <div
      data-slot="plugin-notice"
      className={`flex shrink-0 items-center gap-2 px-3 py-2 ${kit.lineBottom}`}
    >
      <Icon
        className={cn(
          "size-icon shrink-0 self-start",
          tone === "warn"
            ? "text-warn"
            : tone === "error"
              ? "text-error"
              : "text-fg-dim",
        )}
      />
      <div className="min-w-0 flex-1 text-small text-fg-dim">{children}</div>
      {action}
    </div>
  );
}

/** For a notice about something that could not be loaded. */
export function TryAgain({ onClick }: { onClick: () => Promise<void> }) {
  const { t } = useTranslation();
  return (
    <Button onClick={() => void onClick()}>{t("settings.tryAgain")}</Button>
  );
}

/** A row's own button. Its click never opens the row. */
export function RowButton(
  props: Omit<React.ComponentProps<typeof Button>, "variant" | "size">,
) {
  return (
    <span
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
    >
      <Button variant="link" size="xs" {...props} />
    </span>
  );
}

/** Icon, name and marks. A phone gets a second line with the details. */
export function PluginName({
  plugin,
  muted,
  details,
  children,
}: {
  plugin: PluginEntry;
  muted?: boolean;
  /** The second line on a phone, where the other columns are gone. */
  details: React.ReactNode;
  children?: React.ReactNode;
}) {
  const isMobile = useIsMobile();
  return (
    <div className="flex min-w-0 items-center gap-2">
      <PluginIcon
        name={plugin.icon}
        className={cn("size-icon shrink-0 text-fg-dim", muted && "opacity-40")}
      />
      <div
        className={
          // The width left next to the icon, so a long name ends in dots.
          isMobile ? "min-w-0 flex-1" : "max-w-[calc(100%-1.5rem)] shrink-0"
        }
      >
        <div className={cn("truncate", muted && "text-fg-dim")}>
          {plugin.name}
        </div>
        {isMobile && (
          <div className="truncate text-small text-fg-dim">{details}</div>
        )}
      </div>
      {plugin.unverified && <UnverifiedBadge />}
      {plugin.isBeta && <BetaBadge />}
      {children}
    </div>
  );
}

export function PluginSource({ plugin }: { plugin: PluginEntry }) {
  return (
    <SourceBadge source={plugin.source} registryName={plugin.registryName} />
  );
}

export function StatusCell({ plugin }: { plugin: PluginEntry }) {
  const label = usePluginStatusLabel();
  const running = plugin.status === "running";
  const failed = plugin.status === "failed" || plugin.status === "blocked";
  return (
    <span title={failed ? (plugin.lastError ?? undefined) : undefined}>
      <StatusBadge tone={failed ? "bad" : running ? "ok" : "idle"}>
        {label(plugin)}
      </StatusBadge>
    </span>
  );
}
