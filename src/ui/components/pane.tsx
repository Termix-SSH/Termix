import * as React from "react";
import { inlineSign } from "@/i18n/direction";
import { cn } from "@/lib/utils";

/**
 * Which background an area has. Frame: top bar, sidebar, bottom bar. Content:
 * everything inside the frame. Float: menus, dialogs, small panels.
 * check-borders.mjs reads this to check each area's background and lines.
 */
type PaneArea = "frame" | "content" | "float";

/**
 * The one line a pane draws, on its own top or start side (left, or right in
 * right to left). "between" is for
 * a stack of panes: a top line on each but the first, whose top edge is
 * already drawn by what holds the stack.
 */
export type PaneEdge = "top" | "start" | "between" | "none";

const AREA_BG: Record<PaneArea, string> = {
  frame: "bg-frame",
  content: "bg-content",
  float: "bg-frame",
};

const EDGE_LINE: Record<PaneEdge, string> = {
  top: "line-t",
  start: "line-s",
  between: "not-first:line-t",
  none: "",
};

type PaneProps = React.HTMLAttributes<HTMLElement> & {
  area?: PaneArea;
  /** Draw the line at the top or the start. The pane before draws none. */
  edge?: PaneEdge;
  as?: "div" | "section" | "aside" | "header" | "footer" | "nav" | "main";
};

/**
 * Every area on screen is a Pane. Where two areas meet, the later one (below
 * or after it in the reading direction) draws exactly one line on its own top
 * or start edge, so a line can't be doubled or forgotten.
 */
export const Pane = React.forwardRef<HTMLElement, PaneProps>(function Pane(
  { area = "content", edge = "none", as = "div", className, ...props },
  ref,
) {
  const Tag = as as "div";
  return (
    <Tag
      ref={ref as React.Ref<HTMLDivElement>}
      data-area={area}
      data-edge={edge === "none" ? undefined : edge}
      className={cn(
        "min-h-0 min-w-0 text-fg",
        AREA_BG[area],
        EDGE_LINE[edge],
        className,
      )}
      {...props}
    />
  );
});

/**
 * The row of tools at the top of the main part, always in the same spot so
 * switching tools never makes things jump.
 */
export function ToolRow({
  edge = "none",
  className,
  children,
  onWheel,
  ...props
}: React.HTMLAttributes<HTMLElement> & { edge?: PaneEdge }) {
  return (
    <Pane
      role="toolbar"
      // A row too wide for its place scrolls with a plain mouse wheel. Menus
      // opened from it sit elsewhere in the page and are left alone.
      onWheel={(event) => {
        onWheel?.(event);
        const row = event.currentTarget;
        if (row.contains(event.target as Node))
          row.scrollLeft += event.deltaY * inlineSign();
      }}
      edge={edge}
      className={cn(
        "flex h-tool-row shrink-0 items-center gap-1 overflow-x-auto px-2 scrollbar-none",
        className,
      )}
      {...props}
    >
      {children}
    </Pane>
  );
}

/** The end group breaks up too, and its search box keeps a readable width. */
const END_WRAPS = cn(
  "*:data-[slot=action-end]:grow *:data-[slot=action-end]:flex-wrap *:data-[slot=action-end]:justify-end",
  "*:data-[slot=action-end]:*:data-[slot=search-box]:w-auto *:data-[slot=action-end]:*:data-[slot=search-box]:max-w-list",
  "*:data-[slot=action-end]:*:data-[slot=search-box]:grow *:data-[slot=action-end]:*:data-[slot=search-box]:basis-compact-list",
);

/**
 * The row above a table or cards: the main button first, then other
 * buttons, then filter and view options pushed to the right with `end`.
 */
export function ActionRow({
  edge = "none",
  end,
  floating = false,
  className,
  children,
  ...props
}: React.ComponentPropsWithRef<"div"> & {
  edge?: PaneEdge;
  end?: React.ReactNode;
  /**
   * A small rounded box over a live view (a remote screen in full screen)
   * instead of a row across the pane.
   */
  floating?: boolean;
}) {
  return (
    <Pane
      role="toolbar"
      data-slot="action-row"
      area={floating ? "float" : "content"}
      edge={floating ? "none" : edge}
      className={cn(
        "flex shrink-0 items-center gap-2 overflow-x-auto px-3 scrollbar-none",
        floating
          ? "h-action-row max-w-full rounded-card line-box px-2 shadow-menu pointer-coarse:h-auto pointer-coarse:min-h-action-row pointer-coarse:py-1"
          : // A narrow place gets more rows instead of buttons past the edge.
            cn("min-h-action-row flex-wrap py-1", END_WRAPS),
        className,
      )}
      {...props}
    >
      {children}
      {end && (
        <div
          data-slot="action-end"
          className="ms-auto flex min-w-0 items-center gap-2"
        >
          {end}
        </div>
      )}
    </Pane>
  );
}

/** The bottom bar: frame color, small dim text, the line on top. */
export function StatusBar({
  className,
  children,
  ...props
}: React.HTMLAttributes<HTMLElement>) {
  return (
    <Pane
      as="footer"
      area="frame"
      edge="top"
      className={cn(
        "flex h-status-bar shrink-0 items-center gap-3 overflow-hidden px-2 text-small text-fg-dim [&_svg]:size-icon",
        className,
      )}
      {...props}
    >
      {children}
    </Pane>
  );
}

export function StatusBarItem({
  className,
  ...props
}: React.HTMLAttributes<HTMLSpanElement>) {
  return (
    <span
      className={cn("inline-flex shrink-0 items-center gap-1", className)}
      {...props}
    />
  );
}

/** Read-only code and report text in a field-colored box. */
export function CodePreview({
  className,
  ...props
}: React.ComponentProps<"pre">) {
  return (
    <pre
      tabIndex={0}
      translate="no"
      className={cn(
        "max-h-form-width overflow-auto rounded-card bg-field p-3 font-mono text-small",
        className,
      )}
      {...props}
    />
  );
}
