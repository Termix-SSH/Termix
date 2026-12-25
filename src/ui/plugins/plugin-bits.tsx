import { useTranslation } from "react-i18next";
import { Badge } from "@/components/badge";
import { AlertIcon } from "@/components/icons";
import { cn } from "@/lib/utils";
import {
  capabilityRisk,
  formatCount,
  hasSourceBadge,
  isSevere,
} from "./plugin-model";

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
      <span
        className="size-icon shrink-0"
        title={
          severe
            ? t(`plugins.manager.risk.${capabilityRisk(capability)}`)
            : undefined
        }
      >
        {severe && <AlertIcon className="size-icon text-error" />}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <span>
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
    <Badge variant="warn" title={t("plugins.manager.unverifiedHint")}>
      {t("plugins.manager.unverified")}
    </Badge>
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
    <Badge
      variant="neutral"
      title={t(`plugins.manager.registries.${source}BadgeHint`, {
        name: label,
      })}
    >
      <span className="max-w-form-label truncate">{label}</span>
    </Badge>
  );
}

export function BetaBadge() {
  const { t } = useTranslation();
  return (
    <Badge variant="accent" title={t("plugins.manager.beta.badgeHint")}>
      {t("plugins.manager.beta.badge")}
    </Badge>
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
