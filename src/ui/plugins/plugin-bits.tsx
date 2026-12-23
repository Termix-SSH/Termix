import "@/i18n/parts/plugin-capabilities";
import { useTranslation } from "react-i18next";
import { PluginIcon } from "@/lib/plugin-icon";
import { cn } from "@/lib/utils";
import {
  capabilityRisk,
  formatCount,
  hasSourceBadge,
  isSevere,
} from "./plugin-model";

import { kit } from "@/components/kit-looks";
export function PluginIconBox({
  name,
  size = "md",
  muted,
}: {
  name?: string;
  size?: "row" | "sm" | "md" | "lg";
  muted?: boolean;
}) {
  if (size === "row")
    return (
      <PluginIcon
        name={name}
        className={cn("size-icon shrink-0 text-accent", muted && "opacity-40")}
      />
    );
  const box =
    size === "lg"
      ? "size-action-row"
      : size === "sm"
        ? "size-control"
        : "size-control";
  const glyph =
    size === "lg" ? "size-icon" : size === "sm" ? "size-icon" : "size-4";
  return (
    <div
      className={cn(
        box,
        `flex shrink-0 items-center justify-center rounded-control ${kit.hoverFill} ${kit.lineBox}`,
        muted && "opacity-40",
      )}
    >
      <PluginIcon name={name} className={cn(glyph, "text-accent")} />
    </div>
  );
}

/** One capability as its consequence, with a mark only on the severe ones. */
export function CapabilityRow({
  capability,
  showId,
  className,
}: {
  capability: string;
  showId?: boolean;
  className?: string;
}) {
  const { t } = useTranslation();
  const severe = isSevere(capability);
  return (
    <div className={cn("flex items-start gap-2", className)}>
      <span className="mt-0 flex size-4 shrink-0 items-center justify-center">
        {severe && (
          <span
            className={`flex size-4 items-center justify-center text-small font-strong text-error ${kit.errorBox}`}
            title={t(`plugins.manager.risk.${capabilityRisk(capability)}`)}
          >
            !
          </span>
        )}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="text-small font-strong">
          {t(`plugins.capabilities.${capability}.title`, {
            defaultValue: capability,
            nsSeparator: false,
          })}
        </span>
        <span className="text-small text-fg-dim">
          {t(`plugins.capabilities.${capability}.consequence`, {
            defaultValue: "",
            nsSeparator: false,
          })}
        </span>
      </div>
      {showId && (
        <span className="shrink-0 text-small text-fg-dim">{capability}</span>
      )}
    </div>
  );
}

/** Permanent mark on anything installed without a registry signature. */
export function UnverifiedBadge() {
  const { t } = useTranslation();
  return (
    <span
      className={`inline-block shrink-0 rounded-pill px-2 text-small font-strong text-warn ${kit.lineBox}`}
      title={t("plugins.manager.unverifiedHint")}
    >
      {t("plugins.manager.unverified")}
    </span>
  );
}

/** Marks a plugin from the community registry or a custom one. */
export function SourceBadge({
  source,
  registryName,
}: {
  source: string;
  registryName?: string | null;
}) {
  const { t } = useTranslation();
  if (!hasSourceBadge(source)) return null;
  const label =
    source === "community"
      ? t("plugins.manager.registries.communityBadge")
      : (registryName ?? t("plugins.manager.registries.customBadge"));
  return (
    <span
      className={`inline-block max-w-form-label shrink-0 truncate rounded-pill px-2 align-middle text-small font-strong text-fg-dim ${kit.hoverFill} ${kit.lineBox}`}
      title={t(`plugins.manager.registries.${source}BadgeHint`, {
        name: label,
      })}
    >
      {label}
    </span>
  );
}

export function BetaBadge() {
  const { t } = useTranslation();
  return (
    <span
      className={`inline-block shrink-0 px-1 py-0 text-small font-strong text-accent ${kit.selected} ${kit.pickedBox}`}
      title={t("plugins.manager.beta.badgeHint")}
    >
      {t("plugins.manager.beta.badge")}
    </span>
  );
}

/** How often the plugin's release files were downloaded. */
export function DownloadCount({ count }: { count: number | null }) {
  const { t } = useTranslation();
  if (count === null || count <= 0) return null;
  return (
    <span title={t("plugins.manager.count.downloadsHint")}>
      {t("plugins.manager.count.downloads", {
        count,
        formatted: formatCount(count),
      })}
    </span>
  );
}
