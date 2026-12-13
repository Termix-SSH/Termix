import * as React from "react";
import { cn } from "@/lib/utils";
import {
  RowContextMenu,
  RowMenuButton,
  type RowAction,
} from "@/components/row-actions";

/**
 * One row in a list: an icon, a title, dim detail text, and actions that
 * are always visible (never only on hover). Selected rows take the selected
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
  return (
    <RowContextMenu actions={actions}>
      <div
        role="option"
        aria-selected={selected}
        tabIndex={0}
        data-slot="list-row"
        data-selected={selected || undefined}
        onClick={onSelect}
        onDoubleClick={onOpen}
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
        <span className="min-w-0 flex-1 truncate">{title}</span>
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
