import type { ReactNode } from "react";
import { useInSeamlessTile } from "@/components/tile-grid/context";
import { cn } from "@/lib/utils";

/** Default cap (px) for a scrollable card body before it scrolls. */
const DEFAULT_SCROLL_MAX = 360;

/**
 * Card shell for Host Metrics tiles. In the masonry grid tiles are
 * content-sized (auto height), so the card grows to fit its content. Scrollable
 * cards (long lists/logs) cap their body at `scrollMax` px and scroll beyond,
 * which keeps the masonry tidy while short cards stay compact.
 */
export function MetricCard({
  title,
  icon,
  action,
  children,
  bodyClassName,
  scroll = false,
  scrollMax = DEFAULT_SCROLL_MAX,
}: {
  title: string;
  icon: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  bodyClassName?: string;
  /** When true the body caps its height and scrolls instead of growing. */
  scroll?: boolean;
  /** Max body height in px for scrollable cards. */
  scrollMax?: number;
}) {
  // In an edge to edge tile grid the grid draws the lines.
  const tiled = useInSeamlessTile();
  return (
    <div
      data-tile-card=""
      className={cn(
        "flex min-h-0 flex-col overflow-hidden",
        !tiled && "border border-line",
      )}
    >
      <div className="card-head flex h-row shrink-0 items-center gap-2 line-b px-3 pointer-coarse:h-auto pointer-coarse:min-h-row pointer-coarse:py-1">
        <span className="flex shrink-0 text-fg-dim [&_svg]:size-icon">
          {icon}
        </span>
        <span className="min-w-0 flex-1 truncate text-small font-strong text-fg">
          {title}
        </span>
        {action && <div className="ml-auto shrink-0">{action}</div>}
      </div>
      <div
        className={cn(
          "min-h-0 flex-1 px-3 py-3 md:px-4",
          scroll ? "overflow-y-auto thin-scrollbar" : "overflow-hidden",
          bodyClassName,
        )}
        style={scroll ? { maxHeight: scrollMax } : undefined}
      >
        {children}
      </div>
    </div>
  );
}
