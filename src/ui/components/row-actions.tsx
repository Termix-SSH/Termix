import * as React from "react";
import { useTranslation } from "react-i18next";
import { KebabHorizontalIcon } from "@/components/icons";
import { IconButton } from "@/components/button";
import { cn } from "@/lib/utils";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/context-menu";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/dropdown-menu";

/**
 * One thing a row can do. The same list fills the row's menu button, its
 * buttons and its right click menu, so they always match.
 */
export interface RowAction {
  id: string;
  label: string;
  icon?: React.ReactNode;
  danger?: boolean;
  disabled?: boolean;
  /** Draw a line above this item. */
  separator?: boolean;
  onSelect: () => void;
}

/**
 * The same actions as icon buttons, one slot per id in this order. A row
 * without one keeps the slot empty, so the others stay in place.
 */
export function RowActionButtons({
  actions,
  ids,
}: {
  actions: RowAction[];
  ids: readonly string[];
}) {
  return ids.map((id) => {
    const action = actions.find((entry) => entry.id === id);
    if (!action)
      return (
        <span
          key={id}
          aria-hidden
          className="size-control shrink-0 pointer-coarse:size-touch"
        />
      );
    return (
      <IconButton
        key={id}
        label={action.label}
        disabled={action.disabled}
        className={cn(
          "group-data-selected:text-selected-fg",
          action.danger && "hover:text-error",
        )}
        onClick={(event) => {
          event.stopPropagation();
          action.onSelect();
        }}
        onDoubleClick={(event) => event.stopPropagation()}
      >
        {action.icon}
      </IconButton>
    );
  });
}

/** The "..." button at the end of a row. */
export function RowMenuButton({
  actions,
  label,
}: {
  actions: RowAction[];
  label?: string;
}) {
  const { t } = useTranslation();
  if (actions.length === 0) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton
          label={
            label ?? t("common.moreActions", { defaultValue: "More actions" })
          }
          className="group-data-selected:text-selected-fg"
          onClick={(event) => event.stopPropagation()}
          onDoubleClick={(event) => event.stopPropagation()}
        >
          <KebabHorizontalIcon />
        </IconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {actions.map((action) => (
          <React.Fragment key={action.id}>
            {action.separator && <DropdownMenuSeparator />}
            <DropdownMenuItem
              variant={action.danger ? "danger" : "default"}
              disabled={action.disabled}
              onSelect={action.onSelect}
            >
              {action.icon}
              {action.label}
            </DropdownMenuItem>
          </React.Fragment>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Wraps a row so a right click opens its actions. */
export function RowContextMenu({
  actions,
  children,
}: {
  actions: RowAction[] | undefined;
  children: React.ReactElement;
}) {
  if (!actions || actions.length === 0) return children;
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ContextMenuContent>
        {actions.map((action) => (
          <React.Fragment key={action.id}>
            {action.separator && <ContextMenuSeparator />}
            <ContextMenuItem
              variant={action.danger ? "danger" : "default"}
              disabled={action.disabled}
              onSelect={action.onSelect}
            >
              {action.icon}
              {action.label}
            </ContextMenuItem>
          </React.Fragment>
        ))}
      </ContextMenuContent>
    </ContextMenu>
  );
}
