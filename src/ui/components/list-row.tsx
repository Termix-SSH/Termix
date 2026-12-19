import * as React from "react";
import { cn } from "@/lib/utils";
import {
  insideRow,
  RowContextMenu,
  RowMenuButton,
  type RowAction,
} from "@/components/row-actions";

/**
 * One row in a list: an icon, a title, dim detail text, and actions that
 * are always visible (never only on hover). Put rows in a role="group" with
 * a name. Selected rows take the selected
 * color and their dim text turns to the selected text color.
 */
export function ListRow({
  icon,
  title,
  detail,
  end,
  selected = false,
  actions,
  onSelect,
  onOpen,
  className,
}: {
  icon?: React.ReactNode;
  title: React.ReactNode;
  detail?: React.ReactNode;
  /** Badges or small values at the right, before the menu button. */
  end?: React.ReactNode;
  selected?: boolean;
  /** Fills the row menu and the right click menu. */
  actions?: RowAction[];
  onSelect?: () => void;
  /** Double click or Enter. */
  onOpen?: () => void;
  className?: string;
}) {
  const titleId = React.useId();
  // A group, not an option: the row holds its own menu button, and an option
  // may not hold anything you can click.
  return (
    <RowContextMenu actions={actions}>
      <div
        role="group"
        aria-labelledby={titleId}
        aria-current={selected || undefined}
        tabIndex={0}
        data-slot="list-row"
        data-selected={selected || undefined}
        onClick={(event) => {
          if (insideRow(event)) onSelect?.();
        }}
        onDoubleClick={(event) => {
          if (insideRow(event)) onOpen?.();
        }}
        onKeyDown={(event) => {
          if (event.target !== event.currentTarget) return;
          if (event.key === "Enter") (onOpen ?? onSelect)?.();
          else if (event.key === " ") {
            event.preventDefault();
            onSelect?.();
          }
        }}
        className={cn(
          "group flex h-row min-w-0 cursor-default select-none items-center gap-2 px-2 text-normal text-fg outline-none hover:bg-hover focus-visible:bg-hover pointer-coarse:min-h-touch",
          "data-selected:bg-selected data-selected:text-selected-fg data-selected:hover:bg-selected",
          "[&>svg]:size-icon [&>svg]:shrink-0 [&>svg]:text-fg-dim data-selected:[&>svg]:text-selected-fg",
          className,
        )}
      >
        {icon}
        <span id={titleId} className="min-w-0 flex-1 truncate">
          {title}
        </span>
        {detail && (
          <span className="min-w-0 max-w-1/2 truncate text-fg-dim group-data-selected:text-selected-fg">
            {detail}
          </span>
        )}
        {end}
        {actions && actions.length > 0 && <RowMenuButton actions={actions} />}
      </div>
    </RowContextMenu>
  );
}

/**
 * A row that does one thing when clicked, like opening a host. Holds any
 * content, so slots with their own controls can sit inside it.
 */
export function RowButton({
  onClick,
  title,
  className,
  children,
}: {
  onClick: () => void;
  title?: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div
      role="button"
      tabIndex={0}
      title={title}
      data-slot="row-button"
      onClick={onClick}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return;
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        onClick();
      }}
      className={cn(
        "flex h-row min-w-0 cursor-default items-center gap-2 px-3 text-left text-normal text-fg outline-none hover:bg-hover focus-visible:bg-hover pointer-coarse:min-h-touch",
        className,
      )}
    >
      {children}
    </div>
  );
}
