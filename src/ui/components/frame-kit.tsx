import * as React from "react";
import { inlineSign } from "@/i18n/direction";
import { useInertOutside } from "@/lib/use-inert-outside";
import { cn } from "@/lib/utils";
import { XIcon } from "@/components/icons";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/tooltip";

/**
 * The parts the app frame is made of: sidebar rows, the buttons in the tool
 * row and the bottom bar, and the box over the page. Kept here so the frame
 * itself draws no lines or backgrounds of its own.
 */

type NavRowProps = Omit<React.HTMLAttributes<HTMLDivElement>, "title"> & {
  icon?: React.ReactNode;
  label: React.ReactNode;
  selected?: boolean;
  /** Green text, for a host with something open. */
  tone?: "ok";
  /** Close or pin buttons at the right. */
  end?: React.ReactNode;
  /** Sub rows, like a host's open terminals. */
  depth?: 0 | 1;
  /** Text for the tooltip and screen readers when the label is cut off. */
  title?: string;
};

/** One row in the sidebar: a page, an open host, or a tool in the tool list. */
export const NavRow = React.forwardRef<HTMLDivElement, NavRowProps>(
  function NavRow(
    {
      icon,
      label,
      selected = false,
      tone,
      end,
      depth = 0,
      title,
      className,
      onKeyDown,
      onClick,
      ...props
    },
    ref,
  ) {
    const labelId = React.useId();
    // A button may not hold other buttons, so a row with end buttons is a
    // group named by its label. Enter and Space still open it.
    return (
      <div
        ref={ref}
        role={end ? "group" : "button"}
        aria-labelledby={end ? labelId : undefined}
        tabIndex={0}
        title={title}
        aria-current={selected ? "page" : undefined}
        data-slot="nav-row"
        data-selected={selected || undefined}
        data-tone={tone}
        onClick={onClick}
        onKeyDown={(event) => {
          onKeyDown?.(event);
          if (event.defaultPrevented || event.target !== event.currentTarget)
            return;
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            onClick?.(event as unknown as React.MouseEvent<HTMLDivElement>);
          }
        }}
        className={cn(
          "group flex h-row w-full min-w-0 shrink-0 cursor-default select-none items-center gap-2 px-3 text-normal text-fg outline-none hover:bg-hover focus-visible:bg-hover pointer-coarse:min-h-touch",
          "data-selected:bg-selected data-selected:text-selected-fg data-selected:hover:bg-selected",
          "data-[tone=ok]:text-ok data-selected:data-[tone=ok]:text-selected-fg",
          "[&>svg]:size-icon [&>svg]:shrink-0 [&>svg]:text-fg-dim data-selected:[&>svg]:text-selected-fg",
          depth === 1 && "ps-6",
          className,
        )}
        {...props}
      >
        {icon}
        <span id={labelId} className="min-w-0 flex-1 truncate">
          {label}
        </span>
        {end}
      </div>
    );
  },
);

/**
 * A small button at the end of a row: shown on hover or focus with a mouse,
 * always shown on touch screens, where there is no hover.
 */
export function RowEndButton({
  label,
  className,
  children,
  always = false,
  onClick,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  label: string;
  always?: boolean;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      data-slot="row-end-button"
      className={cn(
        "-my-1 size-6 shrink-0 items-center justify-center rounded-control text-fg-dim hover:bg-hover hover:text-fg [&_svg]:size-icon",
        always
          ? "inline-flex"
          : "hidden group-hover:inline-flex group-focus-within:inline-flex pointer-coarse:inline-flex",
        className,
      )}
      onClick={(event) => {
        event.stopPropagation();
        onClick?.(event);
      }}
      onDoubleClick={(event) => event.stopPropagation()}
      {...props}
    >
      {children}
    </button>
  );
}

/**
 * The label twice: the bold copy is hidden and only holds the width, so a
 * tab never grows when it turns bold.
 */
function SteadyLabel({ children }: { children: React.ReactNode }) {
  return (
    <span className="grid min-w-0">
      <span className="col-start-1 row-start-1 truncate">{children}</span>
      <span
        aria-hidden
        className="invisible col-start-1 row-start-1 truncate font-strong"
      >
        {children}
      </span>
    </span>
  );
}

/** Arrow keys, Home and End move between the tabs of a tab list. */
export function moveBetweenTabs(event: React.KeyboardEvent<HTMLElement>) {
  const list = event.currentTarget;
  const from = (event.target as HTMLElement).closest<HTMLElement>("[role=tab]");
  if (!from || from !== event.target || event.defaultPrevented) return;
  if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
  const tabs = [...list.querySelectorAll<HTMLElement>("[role=tab]")];
  const at = tabs.indexOf(from);
  const ahead = list.getAttribute("aria-orientation") === "vertical";
  const step = inlineSign();
  const to =
    event.key === "Home"
      ? 0
      : event.key === "End"
        ? tabs.length - 1
        : event.key === (ahead ? "ArrowDown" : "ArrowRight")
          ? at + (ahead ? 1 : step)
          : event.key === (ahead ? "ArrowUp" : "ArrowLeft")
            ? at - (ahead ? 1 : step)
            : null;
  if (to === null) return;
  event.preventDefault();
  tabs[(to + tabs.length) % tabs.length].focus();
}

type ToolTabProps = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  icon?: React.ReactNode;
  active?: boolean;
  /** Shows a close button, for tools opened a second time. */
  onClose?: () => void;
  closeLabel?: string;
  /** Only the icon, with the label as its tooltip, for a pane's own row. */
  compact?: boolean;
  /** Full width, for the tool list beside the page. */
  stacked?: boolean;
};

/**
 * A tool in the host tool row: a rounded pill, filled and bold when it is
 * the one in front. Put the tabs in a tablist. The compact one is a square
 * icon pill for tight rows like a split pane's header.
 */
export const ToolTab = React.forwardRef<HTMLButtonElement, ToolTabProps>(
  function ToolTab(
    {
      icon,
      active = false,
      onClose,
      closeLabel,
      compact = false,
      stacked = false,
      className,
      children,
      ...props
    },
    ref,
  ) {
    if (compact) {
      return (
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              ref={ref}
              type="button"
              role="tab"
              aria-selected={active}
              aria-label={typeof children === "string" ? children : undefined}
              className={cn(
                "inline-flex size-control shrink-0 items-center justify-center rounded-control outline-none focus-visible:bg-hover pointer-coarse:size-touch [&_svg]:size-icon [&_svg]:shrink-0",
                active
                  ? "bg-hover text-fg"
                  : "text-fg-dim hover:bg-hover hover:text-fg",
                className,
              )}
              {...props}
              data-slot="tool-tab"
              data-compact=""
              data-active={active || undefined}
            >
              {icon}
            </button>
          </TooltipTrigger>
          <TooltipContent>{children}</TooltipContent>
        </Tooltip>
      );
    }
    const pill = cn(
      "inline-flex h-control shrink-0 items-center rounded-control text-normal pointer-coarse:min-h-touch",
      stacked && "w-full",
      active
        ? "bg-hover font-strong text-fg"
        : "text-fg-dim hover:bg-hover hover:text-fg",
    );
    const button = (
      <button
        ref={ref}
        type="button"
        role="tab"
        aria-selected={active}
        className={cn(
          "inline-flex h-full min-w-0 items-center gap-2 rounded-control outline-none focus-visible:bg-hover [&_svg]:size-icon [&_svg]:shrink-0",
          onClose ? "ps-3 pe-1" : cn(pill, "px-3"),
          stacked && "justify-start",
          stacked && onClose && "flex-1",
          className,
        )}
        {...props}
        aria-keyshortcuts={onClose ? "Delete" : props["aria-keyshortcuts"]}
        onKeyDown={(event) => {
          props.onKeyDown?.(event);
          if (onClose && event.key === "Delete" && !event.defaultPrevented) {
            event.preventDefault();
            onClose();
          }
        }}
        // After the props, so a menu trigger around it keeps these.
        data-slot="tool-tab"
        data-active={active || undefined}
      >
        {icon}
        <SteadyLabel>{children}</SteadyLabel>
      </button>
    );
    if (!onClose) return button;
    return (
      <span
        data-slot="tool-tab-group"
        data-active={active || undefined}
        className={cn(pill, "pe-2")}
      >
        {button}
        {/* A tab list may only hold tabs, so screen readers and the
            keyboard close the tab with Delete instead. */}
        <RowEndButton
          always
          label={closeLabel ?? ""}
          onClick={onClose}
          aria-hidden
          tabIndex={-1}
        >
          <XIcon />
        </RowEndButton>
      </span>
    );
  },
);

type BarTabProps = Omit<React.HTMLAttributes<HTMLDivElement>, "title"> & {
  icon: React.ReactNode;
  label?: React.ReactNode;
  /** Full label for the tooltip when it is cut off. */
  title?: string;
  active?: boolean;
  /** Small buttons before the close button. */
  tools?: React.ReactNode;
  onClose?: () => void;
  closeLabel?: string;
  labelStyle?: React.CSSProperties;
  /** The bar sits under the page, so the tab hangs from its top line. */
  bottom?: boolean;
};

/**
 * A tab in the window tab bar. The one in front has the page color, rounded
 * top corners and the accent along its top. Every close button sits at the
 * same place at the tab's end.
 */
export const BarTab = React.forwardRef<HTMLDivElement, BarTabProps>(
  function BarTab(
    {
      icon,
      label,
      title,
      active = false,
      tools,
      onClose,
      closeLabel,
      labelStyle,
      bottom = false,
      className,
      children,
      onKeyDown,
      "aria-label": ariaLabel,
      ...props
    },
    ref,
  ) {
    return (
      <div
        ref={ref}
        className={cn(
          "group/tab relative flex min-w-0 max-w-tab shrink-0 cursor-default select-none items-center gap-2 self-stretch px-3 text-normal outline-none has-focus-visible:bg-hover md:max-w-none",
          bottom ? "mb-1 rounded-b-control" : "mt-1 rounded-t-control",
          active
            ? cn(
                bottom ? "tab-mark-bottom" : "tab-mark-top",
                "bg-content text-fg",
              )
            : "text-fg-dim hover:bg-hover hover:text-fg",
          onClose && "pe-2",
          className,
        )}
        {...props}
        data-slot="bar-tab"
        data-active={active || undefined}
      >
        {/* A tab may not hold buttons or fields, so they sit beside it. A
            click bubbles to the box around both. */}
        <div
          role="tab"
          tabIndex={active ? 0 : -1}
          aria-selected={active}
          aria-label={ariaLabel}
          aria-keyshortcuts={onClose ? "Delete" : undefined}
          onKeyDown={(event) => {
            onKeyDown?.(event);
            if (event.defaultPrevented) return;
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              event.currentTarget.click();
            } else if (event.key === "Delete" && onClose) {
              event.preventDefault();
              onClose();
            }
          }}
          className="flex min-w-0 items-center gap-2 self-stretch outline-none [&>svg]:size-icon [&>svg]:shrink-0"
        >
          {icon}
          {label !== undefined && (
            <span className="min-w-0 truncate" style={labelStyle} title={title}>
              {label}
            </span>
          )}
        </div>
        {children}
        {(tools || onClose) && (
          // For the mouse: the tab's menu has the same things, and Delete
          // closes it.
          <span aria-hidden className="flex shrink-0 items-center">
            {tools}
            {onClose && (
              <RowEndButton
                always
                label={closeLabel ?? ""}
                tabIndex={-1}
                onPointerDown={(event) => event.stopPropagation()}
                onClick={onClose}
              >
                <XIcon />
              </RowEndButton>
            )}
          </span>
        )}
      </div>
    );
  },
);

/** A button in the bottom bar. Only buttons change color on hover. */
export const BarButton = React.forwardRef<
  HTMLButtonElement,
  React.ButtonHTMLAttributes<HTMLButtonElement> & {
    tone?: "ok" | "warn" | "error";
  }
>(function BarButton({ tone, className, ...props }, ref) {
  return (
    <button
      ref={ref}
      type="button"
      data-slot="bar-button"
      data-tone={tone}
      className={cn(
        "inline-flex h-full min-w-0 shrink-0 items-center gap-1 px-2 text-small text-fg-dim outline-none hover:bg-hover hover:text-fg focus-visible:bg-hover",
        "data-[tone=ok]:text-ok data-[tone=warn]:text-warn data-[tone=error]:text-error",
        className,
      )}
      {...props}
    />
  );
});

/** The box over the page for Find anything: a dimmed page and a float pane. */
export function OverlayBox({
  label,
  onClose,
  className,
  children,
  ...props
}: React.HTMLAttributes<HTMLDivElement> & {
  label: string;
  onClose: () => void;
}) {
  const box = React.useRef<HTMLDivElement>(null);
  useInertOutside(box);
  return (
    <div
      ref={box}
      className="fixed inset-0 z-[100] flex items-center justify-center bg-overlay p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={label}
        data-area="float"
        className={cn(
          "flex max-h-dialog w-full max-w-dialog flex-col overflow-hidden rounded-card line-box bg-frame text-fg shadow-dialog",
          className,
        )}
        {...props}
      >
        {children}
      </div>
    </div>
  );
}

/** A plain text input that fills its row, for search boxes inside a pane. */
export const BareInput = React.forwardRef<
  HTMLInputElement,
  React.InputHTMLAttributes<HTMLInputElement>
>(function BareInput({ className, ...props }, ref) {
  return (
    <input
      ref={ref}
      className={cn(
        "h-full min-w-0 flex-1 bg-transparent text-normal text-fg outline-none placeholder:text-fg-dim",
        className,
      )}
      {...props}
    />
  );
});

/** A line between rows inside the sidebar. */
export function FrameRule({ className }: { className?: string }) {
  return <div aria-hidden className={cn("mx-3 my-1 line-t", className)} />;
}
