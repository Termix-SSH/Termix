import type { VersionInfo } from "@/api/system-status-api";
import { useTranslation } from "react-i18next";
import { cn } from "@/lib/utils";

interface VersionBadgeProps {
  status: NonNullable<VersionInfo["status"]>;
  releaseUrl?: string;
  className?: string;
}

export function VersionBadge({
  status,
  releaseUrl,
  className = "",
}: VersionBadgeProps) {
  const { t } = useTranslation();
  if (status === "unknown" || status === "update_check_disabled") return null;

  const badgeClassName = cn(
    "text-small px-1 py-0 font-strong",
    status === "beta"
      ? "text-link"
      : status === "requires_update"
        ? "text-warn"
        : "bg-selected text-link",
    className,
  );

  const label =
    status === "beta"
      ? t("dashboard.beta").toUpperCase()
      : status === "requires_update"
        ? t("dashboard.updateAvailable").toUpperCase()
        : t("dashboardTab.stable");

  // Only the update case leads anywhere. Wherever this badge is rendered it is
  // the one place a pending release is announced, so it also has to be the way
  // to reach it -- otherwise "UPDATE AVAILABLE" is a dead end. The label alone
  // does not say where the link goes, hence the spelled-out accessible name.
  if (status === "requires_update" && releaseUrl) {
    const linkLabel = t("versionCheck.updateLinkLabel");
    return (
      <a
        href={releaseUrl}
        target="_blank"
        rel="noopener noreferrer"
        title={linkLabel}
        aria-label={linkLabel}
        className={cn(badgeClassName, "cursor-pointer hover:underline")}
      >
        {label}
      </a>
    );
  }

  return <span className={badgeClassName}>{label}</span>;
}
