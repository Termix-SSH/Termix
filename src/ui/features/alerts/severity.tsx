import {
  AlertIcon,
  CheckCircleIcon,
  InfoIcon,
  XCircleIcon,
  type Icon,
} from "@/components/icons";
import { cn } from "@/lib/utils";
import type { Severity } from "../../../types/alerts/types.js";

const ICON: Record<Severity, Icon> = {
  info: InfoIcon,
  success: CheckCircleIcon,
  warning: AlertIcon,
  critical: XCircleIcon,
};

const COLOR: Record<Severity, string> = {
  info: "text-fg-dim",
  success: "text-ok",
  warning: "text-warn",
  critical: "text-error",
};

export function SeverityIcon({
  severity,
  className,
}: {
  severity: Severity;
  className?: string;
}) {
  const Glyph = ICON[severity] ?? InfoIcon;
  return (
    <Glyph
      aria-hidden
      data-status-colors="level"
      className={cn("size-icon shrink-0", COLOR[severity], className)}
    />
  );
}
