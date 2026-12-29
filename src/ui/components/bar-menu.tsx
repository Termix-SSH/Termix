import * as React from "react";
import { cn } from "@/lib/utils";
import { PopoverContent } from "@/components/popover";
import { closeRowProps } from "@/components/close-row";
import {
  menuButtonClass,
  menuDangerButtonClass,
  menuLabelClass,
  menuSeparatorClass,
} from "@/components/menu-styles";

/**
 * The menus that open up from the bottom bar (this connection, jobs,
 * tunnels, connected hosts). One menu box, and every row starts at the
 * same place: facts, items with their icon column, and longer entries.
 */
export function BarMenu({
  label,
  align = "start",
  wide = false,
  className,
  children,
  ...props
}: Omit<React.ComponentProps<typeof PopoverContent>, "side"> & {
  label: string;
  /** Room for entries with a detail line and buttons, like jobs. */
  wide?: boolean;
}) {
  return (
    <PopoverContent
      side="top"
      align={align}
      aria-label={label}
      data-slot="bar-menu"
      className={cn(
        "menu-box flex max-h-dialog flex-col overflow-y-auto p-1",
        wide ? "w-side-list" : "w-auto min-w-menu max-w-side-list",
        className,
      )}
      {...props}
    >
      {children}
    </PopoverContent>
  );
}

/** A dim heading over a group of rows. */
export function BarMenuLabel({ children }: { children: React.ReactNode }) {
  return <div className={menuLabelClass}>{children}</div>;
}

/** The line between groups. Hidden at the ends, so it never doubles. */
export function BarMenuLine() {
  return <div role="separator" className={menuSeparatorClass} />;
}

/** Facts as name and value pairs, the name dim at the left. */
export function BarMenuFacts({
  facts,
}: {
  facts: { label: string; value: React.ReactNode }[];
}) {
  if (facts.length === 0) return null;
  return (
    <dl className="flex flex-col">
      {facts.map((fact) => (
        <div
          key={fact.label}
          className="flex min-h-row items-center justify-between gap-6 px-2"
        >
          <dt className="shrink-0 text-fg-dim">{fact.label}</dt>
          <dd className="min-w-0 truncate text-end tabular-nums">
            {fact.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** One action, with its icon. `end` holds a small button at the right. */
export function BarMenuItem({
  icon,
  label,
  onClick,
  danger = false,
  end,
  onClose,
  title,
}: {
  icon: React.ReactNode;
  label: React.ReactNode;
  onClick: () => void;
  danger?: boolean;
  end?: React.ReactNode;
  /** A row of something open: middle click and Delete close it. */
  onClose?: () => void;
  title?: string;
}) {
  const button = (
    <button
      type="button"
      title={title}
      className={cn(
        danger ? menuDangerButtonClass : menuButtonClass,
        end && "min-w-0 flex-1",
      )}
      onClick={onClick}
      aria-keyshortcuts={onClose ? "Delete" : undefined}
    >
      {icon}
      <span className="min-w-0 flex-1 truncate">{label}</span>
    </button>
  );
  if (!end) return button;
  // The button names the key; the row around it hears it from both buttons.
  const { "aria-keyshortcuts": _keys, ...closes } = closeRowProps(onClose);
  return (
    <div
      className="flex items-center gap-1"
      data-slot="bar-menu-row"
      {...closes}
    >
      {button}
      {end}
    </div>
  );
}

/**
 * A longer row: a title, a dim detail line, optional progress under them and
 * buttons at the right. For jobs and tunnels.
 */
export function BarMenuEntry({
  icon,
  title,
  detail,
  wrapDetail = false,
  progress,
  actions,
}: {
  icon?: React.ReactNode;
  title: React.ReactNode;
  detail?: React.ReactNode;
  /** Shows all of the detail, like why a job failed. */
  wrapDetail?: boolean;
  progress?: React.ReactNode;
  actions?: React.ReactNode;
}) {
  return (
    <div
      data-slot="bar-menu-entry"
      className="flex min-h-row items-center gap-2 px-2 py-1 [&>svg]:size-icon [&>svg]:shrink-0"
    >
      {icon}
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="truncate">{title}</span>
        {detail && (
          <span
            className={cn("text-small text-fg-dim", !wrapDetail && "truncate")}
          >
            {detail}
          </span>
        )}
        {progress}
      </div>
      {actions && (
        <div className="flex shrink-0 items-center gap-1">{actions}</div>
      )}
    </div>
  );
}
