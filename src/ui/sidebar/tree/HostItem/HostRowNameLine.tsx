import type { ReactNode } from "react";
import { useTranslation } from "@/app-api";
import { CarefulMark } from "@/components/careful-mark";
import { CheckboxMark } from "@/components/checkbox";
import { ColorMark } from "@/components/color-mark";
import { PinIcon } from "@/components/icons";
import type { HostRowFields } from "@/types/host-sidebar-preferences";
import type { Host } from "@/types/ui-types";
import { useHostColor } from "../../host-colors";
import { hostTooltip } from "./host-row-model";
import { RowEndButtons } from "./HostRowButtons";
import { ManagedMark, RowLogo, RowName, SubHostToggle } from "./HostRowParts";
import type { useHostRowStatus } from "./use-host-row-status";

/** The row's first line: its marks, the name and the buttons at the end. */
export function HostRowNameLine({
  host,
  compact,
  textSize,
  rowFields,
  status,
  selectionMode,
  selected,
  showOsLogo,
  markOpen,
  dimmed,
  menuOpen,
  expanded,
  onToggleExpand,
  canMove,
  tabIndex,
  onOpenMenu,
  children,
}: {
  host: Host;
  compact: boolean;
  textSize: string;
  rowFields: HostRowFields;
  status: ReturnType<typeof useHostRowStatus>;
  selectionMode: boolean;
  selected: boolean;
  showOsLogo: boolean;
  markOpen: boolean;
  dimmed: boolean;
  menuOpen: boolean;
  expanded: boolean;
  onToggleExpand?: () => void;
  canMove: boolean;
  tabIndex?: number;
  onOpenMenu: (position: { x: number; y: number }) => void;
  /** Badges and tray buttons that share the line. */
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const color = useHostColor(host.id);
  return (
    <div
      data-drag-label
      className={`flex items-center gap-1 min-w-0 ${compact ? "min-h-icon" : ""}`}
    >
      {onToggleExpand && (
        <SubHostToggle expanded={expanded} onToggle={onToggleExpand} />
      )}
      {selectionMode && <CheckboxMark checked={selected} />}
      {compact && showOsLogo && (
        <RowLogo host={host} large={false} dimmed={dimmed} />
      )}
      <ColorMark color={color} />
      <RowName
        name={host.name}
        tooltip={hostTooltip({
          host,
          compact,
          status: status.availability,
          checksOff: status.checksOff,
          t,
        })}
        compact={compact}
        menuOpen={menuOpen}
        markOpen={markOpen}
        dimmed={dimmed}
        textSize={textSize}
      />
      <CarefulMark host={host} />
      {rowFields.showPinIcon && host.pin && (
        <PinIcon className="size-3 text-accent shrink-0" />
      )}
      <ManagedMark host={host} />
      {children}
      <RowEndButtons
        host={host}
        selectionMode={selectionMode}
        menuOpen={menuOpen}
        canMove={canMove}
        tabIndex={tabIndex}
        onOpenMenu={onOpenMenu}
      />
    </div>
  );
}
