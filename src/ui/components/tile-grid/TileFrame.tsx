import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * The look every tile shares with the dashboard: a small title row
 * over a body that scrolls when the tile has a fixed height. The grid draws
 * the lines between tiles. `bare` drops the title row.
 */
export function TileFrame({
  title,
  icon,
  actions,
  bare = false,
  onTitleClick,
  className,
  bodyClassName,
  children,
}: {
  title?: ReactNode;
  icon?: ReactNode;
  actions?: ReactNode;
  bare?: boolean;
  onTitleClick?: () => void;
  className?: string;
  bodyClassName?: string;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        "flex h-full min-h-0 min-w-0 flex-col overflow-hidden",
        className,
      )}
    >
      {!bare && (title || icon || actions) && (
        <div className="card-head flex h-row shrink-0 items-center gap-2 line-b px-3 pointer-coarse:h-auto pointer-coarse:min-h-row pointer-coarse:py-1">
          {icon && (
            <span className="flex shrink-0 text-fg-dim [&_svg]:size-icon">
              {icon}
            </span>
          )}
          {onTitleClick ? (
            <button
              type="button"
              onClick={onTitleClick}
              className="min-w-0 truncate text-left text-small font-strong text-fg hover:text-link"
            >
              {title}
            </button>
          ) : (
            <span className="min-w-0 truncate text-small font-strong text-fg">
              {title}
            </span>
          )}
          {actions && (
            <span className="ml-auto flex shrink-0 items-center gap-1">
              {actions}
            </span>
          )}
        </div>
      )}
      <div
        className={cn(
          "flex min-h-0 flex-1 flex-col overflow-auto thin-scrollbar",
          bodyClassName,
        )}
      >
        {children}
      </div>
    </div>
  );
}
