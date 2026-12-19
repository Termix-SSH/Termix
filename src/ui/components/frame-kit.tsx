import * as React from "react";
import { cn } from "@/lib/utils";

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
          depth === 1 && "pl-6",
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
        "size-icon shrink-0 items-center justify-center rounded-control text-fg-dim hover:bg-hover hover:text-fg [&_svg]:size-full",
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
 * A tool in the host tool row. The one in front has the accent mark. Put the
 * tabs in a tablist; `plain` is for a list that also holds other rows.
 */
export const ToolTab = React.forwardRef<
  HTMLButtonElement,
  React.ButtonHTMLAttributes<HTMLButtonElement> & {
    icon?: React.ReactNode;
    active?: boolean;
    plain?: boolean;
  }
>(function ToolTab(
  { icon, active = false, plain = false, className, children, ...props },
  ref,
) {
  return (
    <button
      ref={ref}
      type="button"
      role={plain ? undefined : "tab"}
      aria-selected={plain ? undefined : active}
      aria-current={plain && active ? "page" : undefined}
      data-slot="tool-tab"
      data-state={active ? "active" : "inactive"}
      className={cn(
        "inline-flex h-full shrink-0 items-center gap-2 px-3 text-normal text-fg-dim outline-none hover:bg-hover hover:text-fg focus-visible:bg-hover [&_svg]:size-icon [&_svg]:shrink-0",
        active && "tab-mark text-fg",
        className,
      )}
      {...props}
    >
      {icon}
      {children}
    </button>
  );
});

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
  return (
    <div
      className="fixed inset-0 z-[100] flex items-start justify-center bg-overlay px-4 pt-tab-bar"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-label={label}
        data-area="float"
        className={cn(
          "mt-tab-bar flex max-h-dialog w-full max-w-dialog flex-col overflow-hidden rounded-card line-box bg-frame text-fg shadow-dialog",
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
