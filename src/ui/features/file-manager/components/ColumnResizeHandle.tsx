import type React from "react";
import { useTranslation } from "react-i18next";
import { cn } from "@/lib/utils";

import { kit } from "@/components/kit-looks";
interface ColumnResizeHandleProps {
  onMouseDown: (event: React.MouseEvent) => void;
  onDoubleClick: (event: React.MouseEvent) => void;
  onClick: (event: React.MouseEvent) => void;
  "data-resizing"?: string;
  onKeyDown: (event: React.KeyboardEvent) => void;
  "aria-valuenow": number;
  "aria-valuemin": number;
  "aria-valuemax": number;
  label: string;
}

/**
 * Thin grab area on the left edge of a list-view header cell. The parent cell
 * must be `relative`. Shows a hairline on hover and while dragging.
 */
export function ColumnResizeHandle({
  label,
  "data-resizing": resizing,
  ...handlers
}: ColumnResizeHandleProps) {
  const { t } = useTranslation();
  return (
    <div
      role="separator"
      tabIndex={0}
      aria-orientation="vertical"
      aria-label={t("common.columnWidthOf", { column: label })}
      data-column-resize-handle
      data-resizing={resizing}
      className={cn(
        "absolute -inset-s-2 top-0 bottom-0 w-3 cursor-col-resize group/handle z-10",
      )}
      {...handlers}
    >
      <div
        className={cn(
          "absolute left-1/2 top-0 bottom-0 w-1 -translate-x-1/2",
          resizing
            ? kit.accentFill
            : `bg-transparent group-focus-visible/handle:bg-accent ${kit.handleHoverAccent}`,
        )}
      />
    </div>
  );
}
