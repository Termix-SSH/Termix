import { useState } from "react";
import { useTranslation } from "@/app-api";
import { HostDataItems } from "@/components/data-view/DataSlot";
import {
  ChevronRightIcon,
  GrabberIcon,
  LockIcon,
  PeopleIcon,
  ServerIcon,
} from "@/components/icons";
import { kit } from "@/components/kit-looks";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/tooltip";
import { useEndSide } from "@/i18n/direction";
import {
  hostBadgesFor,
  hostStatusIndicatorsFor,
  useHostBadges,
  useHostStatusIndicators,
} from "@/registry/host-contributions";
import { useHostRowFrame } from "@/shell/frame/host-row-frame";
import { HostLeadingIcon } from "@/sidebar/HostLeadingIcon";
import type { Host } from "@/types/ui-types";

/** The OS logo, or a server icon. Fades with an offline host. */
export function RowLogo({
  host,
  large,
  dimmed,
}: {
  host: Host;
  large: boolean;
  dimmed: boolean;
}) {
  const fade = dimmed ? "opacity-40" : "";
  return (
    <HostLeadingIcon
      host={host}
      size={large ? "large" : undefined}
      className={
        large ? `ms-2 self-center text-fg-dim ${fade}` : `text-fg-dim ${fade}`
      }
      fallback={
        <ServerIcon
          className={
            large
              ? `ms-2 size-4 shrink-0 self-center text-fg-dim ${fade}`
              : `size-icon shrink-0 text-fg-dim ${fade}`
          }
        />
      }
    />
  );
}

/** The host's name, with its status (and in compact rows more) on hover. */
export function RowName({
  name,
  tooltip,
  compact,
  menuOpen,
  markOpen,
  dimmed,
  textSize,
}: {
  name: string;
  tooltip: string;
  compact: boolean;
  menuOpen: boolean;
  markOpen: boolean;
  dimmed: boolean;
  textSize: string;
}) {
  const endSide = useEndSide();
  const [hovered, setHovered] = useState(false);
  const tone = markOpen ? "text-link" : dimmed ? "text-fg-dim" : "text-fg";
  return (
    <TooltipProvider delayDuration={300}>
      {/* Never over the host menu, nor over what its actions open. */}
      <Tooltip
        open={hovered && !menuOpen}
        onOpenChange={(open) => setHovered(open && !menuOpen)}
      >
        <TooltipTrigger asChild>
          <span
            data-open={markOpen || undefined}
            data-offline={dimmed || undefined}
            className={`${textSize} font-strong truncate ${tone} `}
          >
            {name}
          </span>
        </TooltipTrigger>
        <TooltipContent
          side={endSide}
          className={
            compact ? "max-w-side-list whitespace-pre-line break-words" : ""
          }
        >
          {tooltip}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

/** Marks a host a plugin manages. */
export function ManagedMark({ host }: { host: Host }) {
  const { t } = useTranslation();
  const endSide = useEndSide();
  if (!host.lock) return null;
  return (
    <TooltipProvider delayDuration={300}>
      <Tooltip>
        <TooltipTrigger asChild>
          <span data-testid="host-managed-marker" className="shrink-0">
            <LockIcon className="size-3 text-fg-dim" />
          </span>
        </TooltipTrigger>
        <TooltipContent side={endSide}>
          {t("hosts.managedTooltip", { plugin: host.lock.pluginName })}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

function SharedBadge({ host }: { host: Host }) {
  const { t } = useTranslation();
  const endSide = useEndSide();
  return (
    <TooltipProvider delayDuration={300}>
      <Tooltip>
        <TooltipTrigger asChild>
          <span
            className={`flex items-center gap-1 rounded-pill text-small px-1 py-0 text-link shrink-0 ${kit.selected} ${kit.pickedBox}`}
          >
            <PeopleIcon className="size-3" />
            {t("hosts.sharing.sharedBadge")}
          </span>
        </TooltipTrigger>
        <TooltipContent side={endSide}>
          {t("hosts.sharing.sharedBadgeTooltip", {
            owner: host.ownerUsername || "?",
            level: t(
              `hosts.sharing.levels.${host.permissionLevel ?? "connect"}.label`,
            ),
          })}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

/** Status marks, plugin badges and the shared badge. */
export function RowBadges({
  host,
  showBadges,
  showSharedBadge,
}: {
  host: Host;
  showBadges: boolean;
  showSharedBadge: boolean;
}) {
  const badges = hostBadgesFor(useHostBadges(), host);
  const indicators = hostStatusIndicatorsFor(useHostStatusIndicators(), host);
  const pluginBadges = useHostRowFrame(host.id)?.pluginBadges ?? true;
  return (
    <>
      {indicators.length > 0 && (
        <HostDataItems
          host={host}
          items={indicators}
          className="gap-1"
          noDots
        />
      )}
      {showBadges && pluginBadges && (
        <HostDataItems host={host} items={badges} className="gap-1" noDots />
      )}
      {showSharedBadge && host.isShared && <SharedBadge host={host} />}
    </>
  );
}

/** Opens and closes the action tray, where hover can't. */
export function TrayToggle({
  open,
  onToggle,
  tabIndex,
}: {
  open: boolean;
  onToggle: () => void;
  tabIndex?: number;
}) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      tabIndex={tabIndex}
      aria-expanded={open}
      title={open ? t("hosts.collapseActions") : t("hosts.expandActions")}
      onClick={(e) => {
        e.stopPropagation();
        onToggle();
      }}
      className={`-my-1 ms-auto flex items-center justify-center size-6 rounded-control text-fg-dim hover:text-fg-dim shrink-0 ${kit.hover}`}
    >
      <ChevronRightIcon className={`size-3 ${open ? "rotate-90" : ""}`} />
    </button>
  );
}

/** Shows and hides the hosts nested under this one. */
export function SubHostToggle({
  expanded,
  onToggle,
}: {
  expanded: boolean;
  onToggle: () => void;
}) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      // The arrow keys fold the row.
      tabIndex={-1}
      aria-hidden
      title={expanded ? t("hosts.collapseSubHosts") : t("hosts.expandSubHosts")}
      onClick={(e) => {
        e.stopPropagation();
        onToggle();
      }}
      className="-my-1 flex size-6 shrink-0 items-center justify-center text-fg-dim hover:text-fg"
    >
      <ChevronRightIcon
        className={`size-icon ${expanded ? "rotate-90" : ""}`}
      />
    </button>
  );
}

export function DragHandle() {
  const { t } = useTranslation();
  return (
    <div
      className="flex items-center justify-center w-4 shrink-0 text-fg-dim group-hover:text-fg-dim"
      title={t("hosts.dragToRearrange")}
    >
      <GrabberIcon className="size-3" />
    </div>
  );
}
