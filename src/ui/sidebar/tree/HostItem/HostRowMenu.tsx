import { useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "@/app-api";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/dropdown-menu";
import { KebabHorizontalIcon } from "@/components/icons";
import { lazyPart } from "@/lib/lazy-part";
import type { ItemsProps } from "./HostRowMenuItems";

// The entries load after the first screen, out of the first page load.
const MenuItems = lazyPart(() =>
  import("./HostRowMenuItems").then((m) => m.HostRowMenuItems),
);

/**
 * The trigger moves while the menu is open, so Radix cannot give focus back.
 * This sends it to whatever had it before.
 */
function useFocusReturn(open: boolean) {
  const openedFrom = useRef<Element | null>(null);
  // Runs before the menu takes focus.
  useLayoutEffect(() => {
    if (open) openedFrom.current = document.activeElement;
  }, [open]);
  return (event: Event) => {
    const back = openedFrom.current;
    // A dialog or a tab the menu opened keeps the focus it took.
    if (document.activeElement !== document.body) return;
    if (!(back instanceof HTMLElement) || !back.isConnected) return;
    if (back === document.body) return;
    event.preventDefault();
    back.focus();
  };
}

/**
 * A host's menu, from the row's menu button, a right click or the Hosts page.
 */
export function HostRowMenu({
  open,
  onOpenChange,
  position,
  onClearPosition,
  triggerClass,
  ...items
}: ItemsProps & {
  open: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Where a right click or the row's menu button opened it. */
  position: { x: number; y: number } | null;
  onClearPosition: () => void;
  triggerClass: string;
}) {
  const { t } = useTranslation();
  const returnFocus = useFocusReturn(open);
  const trigger = (
    <button
      title={t("hosts.moreOptions")}
      onClick={(e) => {
        e.stopPropagation();
        onClearPosition();
      }}
      className={
        position
          ? "fixed z-50 size-1 opacity-0 pointer-events-none"
          : triggerClass
      }
      style={position ? { left: position.x, top: position.y } : undefined}
    >
      <KebabHorizontalIcon className="size-icon" />
    </button>
  );

  return (
    <DropdownMenu
      modal={false}
      open={open}
      onOpenChange={(next) => {
        if (!next) onClearPosition();
        onOpenChange?.(next);
      }}
    >
      {position ? (
        createPortal(
          <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>,
          document.body,
        )
      ) : (
        <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
      )}
      <DropdownMenuContent
        align="start"
        className="text-small w-auto min-w-form-label max-w-side-list whitespace-nowrap"
        onCloseAutoFocus={returnFocus}
      >
        <MenuItems {...items} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
