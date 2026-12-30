import { Fragment } from "react";
import { useTranslation } from "@/app-api";
import { RowEndButton } from "@/components/frame-kit";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/dropdown-menu";
import {
  KeyIcon,
  PencilIcon,
  ShareAndroidIcon,
  ThreeBarsIcon,
  XIcon,
} from "@/components/icons";
import { kit } from "@/components/kit-looks";
import { useHostRowFrame } from "@/shell/frame/host-row-frame";
import { pluginIcon } from "@/shell/plugin-icon-component";
import { preloadTabSurface } from "@/shell/tabUtils";
import type { Host } from "@/types/ui-types";
import { RowMoveMenu } from "../RowMoveMenu";
import { copyHostPassword } from "./host-row-copy";
import type { HostRowEntry } from "./host-row-entry";
import {
  canCopyHostPassword,
  canCopyHostSudoPassword,
} from "./host-row-format";
import { RowEntryItems } from "./RowEntryItems";

function ToolButton({
  entry,
  tabIndex,
  className,
}: {
  entry: HostRowEntry;
  tabIndex?: number;
  className: string;
}) {
  const Icon = pluginIcon(entry.icon);
  const preload = () => entry.tabType && preloadTabSurface(entry.tabType);
  if (entry.items) {
    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            tabIndex={tabIndex}
            title={entry.label}
            onClick={(e) => e.stopPropagation()}
            className={className}
          >
            <Icon className="size-icon" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          <RowEntryItems icon={entry.icon} items={entry.items} />
        </DropdownMenuContent>
      </DropdownMenu>
    );
  }
  return (
    <button
      tabIndex={tabIndex}
      title={entry.label}
      onPointerEnter={preload}
      onFocus={preload}
      onClick={(e) => {
        e.stopPropagation();
        entry.run();
      }}
      className={className}
    >
      <Icon className="size-icon" />
    </button>
  );
}

/** The row's own buttons for the ways to open the host. */
export function ToolButtons({
  entries,
  tabIndex,
  className,
}: {
  entries: HostRowEntry[];
  tabIndex?: number;
  className: string;
}) {
  return entries.map((entry, index) => (
    <Fragment key={entry.key}>
      {/* A thin rule between host tools and the other ways to connect. */}
      {index > 0 && entries[index - 1].order < 100 && entry.order >= 100 && (
        <div className={`w-1 h-icon mx-0 shrink-0 ${kit.hoverFill}`} />
      )}
      <ToolButton entry={entry} tabIndex={tabIndex} className={className} />
    </Fragment>
  ));
}

/** Password copies, edit and share, next to the menu button. */
export function ManageButtons({
  host,
  essential,
  onEdit,
  onShare,
  tabIndex,
  className,
}: {
  host: Host;
  /** Only trims buttons the menu also offers. */
  essential: boolean;
  onEdit?: () => void;
  onShare?: () => void;
  tabIndex?: number;
  className: string;
}) {
  const { t } = useTranslation();
  // A shared host's secrets stay with the owner.
  const copies = !essential && !host.isShared;
  return (
    <>
      {copies && canCopyHostPassword(host) && (
        <button
          tabIndex={tabIndex}
          title={t("nav.copyPassword")}
          onClick={(e) => {
            e.stopPropagation();
            void copyHostPassword(host, "password", t);
          }}
          className={className}
        >
          <KeyIcon className="size-icon" />
        </button>
      )}
      {copies && canCopyHostSudoPassword(host) && (
        <button
          tabIndex={tabIndex}
          title={t("nav.copySudoPassword")}
          onClick={(e) => {
            e.stopPropagation();
            void copyHostPassword(host, "sudoPassword", t);
          }}
          className={className}
        >
          <KeyIcon className="size-icon" />
        </button>
      )}
      {onEdit && (
        <button
          tabIndex={tabIndex}
          title={t("hosts.editHostAction")}
          onClick={(e) => {
            e.stopPropagation();
            onEdit();
          }}
          className={className}
        >
          <PencilIcon className="size-icon" />
        </button>
      )}
      {onShare && (
        <button
          tabIndex={tabIndex}
          title={t("hosts.shareHost")}
          onClick={(e) => {
            e.stopPropagation();
            onShare();
          }}
          className={className}
        >
          <ShareAndroidIcon className="size-icon" />
        </button>
      )}
    </>
  );
}

/** Close, menu and move buttons at the end of the name line. */
export function RowEndButtons({
  host,
  selectionMode,
  menuOpen,
  canMove,
  tabIndex,
  onOpenMenu,
}: {
  host: Host;
  selectionMode: boolean;
  menuOpen: boolean;
  canMove: boolean;
  tabIndex?: number;
  onOpenMenu: (position: { x: number; y: number }) => void;
}) {
  const { t } = useTranslation();
  const frame = useHostRowFrame(host.id);
  const close = !!frame?.showClose && frame.openCount(host.id) > 0;
  const menu = !!frame?.menuButton && !selectionMode;
  if (!close && !menu && !canMove) return null;
  return (
    // Two auto margins would share the room and leave the first one midway.
    <span className="ms-auto flex shrink-0 items-center [.ms-auto~&]:ms-0">
      {close && (
        <RowEndButton
          data-testid="host-close"
          tabIndex={tabIndex}
          label={t("frame.closeHost")}
          onClick={(e) => {
            e.stopPropagation();
            frame.close(host.id);
          }}
        >
          <XIcon />
        </RowEndButton>
      )}
      {menu && (
        <RowEndButton
          data-testid="host-menu-button"
          tabIndex={tabIndex}
          always={menuOpen}
          label={t("frame.hostMenu")}
          onClick={(e) => {
            e.stopPropagation();
            const box = e.currentTarget.getBoundingClientRect();
            onOpenMenu({ x: box.left, y: box.bottom });
          }}
        >
          <ThreeBarsIcon />
        </RowEndButton>
      )}
      {canMove && (
        <RowMoveMenu
          rowKey={`host:${host.id}`}
          name={host.name}
          tabIndex={tabIndex}
        />
      )}
    </span>
  );
}
