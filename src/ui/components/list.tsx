import * as React from "react";
import { ChevronRightIcon } from "@/components/icons";
import { Badge } from "@/components/badge";
import { IconButton } from "@/components/button";
import { CheckboxMark } from "@/components/checkbox";
import { cn } from "@/lib/utils";
import {
  RowActionButtons,
  RowContextMenu,
  RowMenuButton,
  type RowAction,
} from "@/components/row-actions";
import { insideRow } from "@/components/inside-row";
import { useStatusColorScheme } from "@/hooks/use-status-color-scheme";
import { useFlushCard } from "@/components/card-context";

/**
 * The one list for one-column rows. Every row is one row high; extra facts
 * sit at the right of the row, never on a second line. A list that fills
 * its pane runs edge to edge and keeps the line under its last row. A list
 * in a flush card uses the card's box. Any other list is a rounded box.
 */
export function List({
  label,
  empty,
  fill = false,
  endLine = false,
  separated = false,
  ref,
  className,
  children,
}: {
  /** Names the list for screen readers. */
  label?: string;
  /** The box itself, which scrolls when it has a height. */
  ref?: React.Ref<HTMLDivElement>;
  /** Shown instead of the rows when there are none. */
  empty?: React.ReactNode;
  /** Fills its pane: scrolls, no box. */
  fill?: boolean;
  /** Keep the divider under the final row. */
  endLine?: boolean;
  separated?: boolean;
  className?: string;
  children?: React.ReactNode;
}) {
  const inFlushCard = useFlushCard();
  const hasRows = React.Children.toArray(children).some(Boolean);
  if (!hasRows && empty === undefined) return null;
  const hideEndLine =
    !endLine &&
    "[&>[data-slot=list-row]:last-child]:border-b-0 [&>[data-slot=list-group]:last-child]:border-b-0";
  return (
    <div
      ref={ref}
      role="group"
      aria-label={label}
      data-slot="list"
      data-fill={fill || undefined}
      data-bare={(!fill && inFlushCard) || undefined}
      className={cn(
        "flex min-w-0 flex-col",
        separated
          ? "gap-2"
          : fill
            ? "min-h-0 flex-1 overflow-y-auto thin-scrollbar"
            : inFlushCard
              ? hideEndLine
              : cn("overflow-hidden rounded-card line-box", hideEndLine),
        className,
      )}
    >
      {hasRows ? children : empty}
    </div>
  );
}

export type ListTone =
  "brand" | "muted" | "success" | "warning" | "destructive" | "none";

const DOT: Record<"status" | "accent", Partial<Record<ListTone, string>>> = {
  status: { success: "bg-ok", warning: "bg-warn", destructive: "bg-error" },
  accent: { success: "bg-accent" },
};

type RowProps = {
  icon?: React.ReactNode;
  title: React.ReactNode;
  /** Dim text after the title, like an address or a time. */
  detail?: React.ReactNode;
  /** Small chips right after the title. */
  badges?: React.ReactNode;
  /** Values or a switch at the right, before the buttons. */
  end?: React.ReactNode;
  /** Before the icon, like a drag handle. */
  leading?: React.ReactNode;
  /** Buttons at the right, always visible. */
  actions?: React.ReactNode;
  /** The row menu button and the right click menu. */
  menu?: RowAction[];
  /** Shows the menu's actions as icon buttons, for one or two of them. */
  menuButtons?: boolean;
  /** Tints the row. The title draws the UnreadDot. */
  unread?: boolean;
  /** A state dot before the title. */
  tone?: ListTone;
  /** A dot in this color, like a group's own color. */
  color?: string;
  navigation?: boolean;
  /** A separate outlined row for lists inside settings. */
  boxed?: boolean;
  selected?: boolean;
  /** Shows a checkbox first and makes the whole row that checkbox. */
  checked?: boolean | "indeterminate";
  /** Shows the hover color, like while its menu is open. */
  active?: boolean;
  /** Title in dim text, like a session left running in the background. */
  dimmed?: boolean;
  onSelect?: () => void;
  /** Double click or Enter. */
  onOpen?: () => void;
  className?: string;
  /** More small parts at the right, after detail. */
  children?: React.ReactNode;
} & Omit<
  React.HTMLAttributes<HTMLDivElement>,
  "title" | "onSelect" | "children" | "onClick"
>;

/**
 * What a screen reader is told a row is. A button may not hold other
 * controls, so a clickable row with its own is a group.
 */
function rowAria(props: RowProps, titleId: string) {
  const { checked, selected, onSelect, onOpen } = props;
  const checkable = checked !== undefined;
  const clickable = !!(onSelect || onOpen);
  const holdsMore = [
    props.actions,
    props.menu?.length,
    props.end,
    props.children,
    props.leading,
    props.badges,
  ].some(Boolean);
  const plain = clickable && !holdsMore && typeof props.title === "string";
  const mixed = checked === "indeterminate" ? ("mixed" as const) : checked;
  return {
    role: props.role ?? (checkable ? "checkbox" : plain ? "button" : "group"),
    "aria-checked": mixed,
    "aria-disabled": checkable && !clickable ? true : undefined,
    "aria-labelledby":
      (plain && !checkable) || props["aria-label"] ? undefined : titleId,
    "aria-current": (selected && !checkable) || undefined,
    tabIndex: props.tabIndex ?? (clickable ? 0 : undefined),
  };
}

function rowClass({
  boxed,
  navigation,
  clickable,
  unread,
  active,
  className,
}: {
  boxed: boolean;
  navigation: boolean;
  clickable: boolean;
  unread: boolean;
  active: boolean;
  className: string | undefined;
}) {
  return cn(
    boxed
      ? "rounded-card line-box bg-content"
      : navigation
        ? "rounded-control"
        : "line-b",
    "group flex h-row min-w-0 shrink-0 select-none items-center gap-2 px-2 text-normal text-fg outline-none pointer-coarse:h-touch",
    clickable ? "cursor-pointer" : "cursor-default",
    unread && "bg-unread",
    "hover:bg-hover focus-visible:bg-hover",
    active && "bg-hover",
    "data-selected:bg-selected data-selected:text-selected-fg data-selected:hover:bg-selected",
    className,
  );
}

/** Enter opens, or selects when there is nothing to open. Space selects. */
function onRowKey(
  event: React.KeyboardEvent,
  select: (() => void) | undefined,
  open: (() => void) | undefined,
) {
  if (event.defaultPrevented || event.target !== event.currentTarget) return;
  if (event.key === "Enter") {
    event.preventDefault();
    (open ?? select)?.();
  } else if (event.key === " " && select) {
    event.preventDefault();
    select();
  }
}

/**
 * One row: icon, title, badges, dim detail, then anything at the right,
 * row buttons and the row menu. Buttons are always visible. `menu` fills
 * both the row menu button and the right click menu with the same items.
 */
export function ListRow(props: RowProps) {
  const {
    icon,
    title,
    detail,
    badges,
    end,
    leading,
    actions,
    menu,
    menuButtons = false,
    unread = false,
    tone = "none",
    color,
    navigation = false,
    boxed = false,
    selected = false,
    checked,
    active = false,
    dimmed = false,
    onSelect,
    onOpen,
    className,
    children,
    ...rest
  } = props;
  const titleId = React.useId();
  const scheme = useStatusColorScheme() === "status" ? "status" : "accent";
  return (
    <RowContextMenu actions={menu}>
      <div
        {...rest}
        {...rowAria(props, titleId)}
        data-slot="list-row"
        data-selected={selected || undefined}
        data-unread={unread || undefined}
        onClick={(event) => {
          if (insideRow(event) && !fromControl(event)) onSelect?.();
        }}
        onDoubleClick={(event) => {
          if (insideRow(event) && !fromControl(event)) onOpen?.();
        }}
        onKeyDown={(event) => {
          rest.onKeyDown?.(event);
          onRowKey(event, onSelect, onOpen);
        }}
        className={rowClass({
          boxed,
          navigation,
          clickable: !!(onSelect || onOpen),
          unread,
          active,
          className,
        })}
      >
        {leading}
        {checked !== undefined && <CheckboxMark checked={checked} />}
        <RowColorDot
          dot={color ? undefined : DOT[scheme][tone]}
          color={color}
        />
        {icon && (
          <span className="flex shrink-0 text-fg-dim group-data-selected:text-selected-fg [&_svg]:size-icon">
            {icon}
          </span>
        )}
        <span
          id={titleId}
          className={cn(
            "min-w-0 truncate",
            detail ? "shrink" : "flex-1",
            dimmed && "text-fg-dim",
          )}
        >
          {title}
        </span>
        {badges && (
          <span className="flex shrink-0 items-center gap-1">{badges}</span>
        )}
        <RowDetail detail={detail} />
        {children}
        {end && <span className="flex shrink-0 items-center gap-1">{end}</span>}
        {actions && (
          <span
            data-slot="list-row-actions"
            className="flex shrink-0 items-center"
          >
            {actions}
          </span>
        )}
        <ListRowMenu actions={menu} buttons={menuButtons} />
      </div>
    </RowContextMenu>
  );
}

function RowDetail({ detail }: { detail: React.ReactNode }) {
  if (!detail) return null;
  return (
    <span
      className="min-w-0 flex-1 truncate text-fg-dim group-data-selected:text-selected-fg"
      title={typeof detail === "string" ? detail : undefined}
    >
      {detail}
    </span>
  );
}

function RowColorDot({ dot, color }: { dot?: string; color?: string }) {
  if (!dot && !color) return null;
  return (
    <span
      aria-hidden
      className={cn("size-2 shrink-0 rounded-pill", dot)}
      style={color ? { backgroundColor: color } : undefined}
    />
  );
}

/** A row's menu button, or its actions as buttons. */
function ListRowMenu({
  actions,
  buttons,
}: {
  actions: RowAction[] | undefined;
  buttons: boolean;
}) {
  if (!actions?.length) return null;
  if (!buttons) return <RowMenuButton actions={actions} />;
  return (
    <span className="flex shrink-0 items-center">
      <RowActionButtons
        actions={actions}
        ids={actions.map((action) => action.id)}
      />
    </span>
  );
}

// Clicks on a button, link, input or switch inside the row are its own.
function fromControl(event: React.MouseEvent<HTMLElement>): boolean {
  const target = event.target as HTMLElement;
  const control = target.closest(
    "button, a, input, select, textarea, label, [role=switch], [role=checkbox]",
  );
  return !!control && control !== event.currentTarget;
}

const BADGE_TONE = {
  muted: "neutral",
  brand: "accent",
  warning: "warn",
  destructive: "error",
  success: "ok",
} as const;

/** A badge for a row, in the list tone names. */
export function ListBadge({
  tone = "muted",
  className,
  children,
}: {
  tone?: keyof typeof BADGE_TONE;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <Badge variant={BADGE_TONE[tone]} className={className}>
      {children}
    </Badge>
  );
}

/**
 * A folder bar in a list: a line above and below, a count and buttons at
 * the right, always visible. Its rows follow it, indented.
 */
export function ListGroup({
  title,
  icon,
  leading,
  count,
  open = true,
  onToggle,
  actions,
  dropActive,
  onDropItem,
  className,
  children,
}: {
  title: React.ReactNode;
  icon?: React.ReactNode;
  /** A control before the name, like a checkbox for the whole group. */
  leading?: React.ReactNode;
  count?: number;
  open?: boolean;
  /** Without it the group can't be closed. */
  onToggle?: () => void;
  actions?: React.ReactNode;
  /** True while something is dragged that could drop in here. */
  dropActive?: boolean;
  onDropItem?: () => void;
  className?: string;
  children?: React.ReactNode;
}) {
  const [dragOver, setDragOver] = React.useState(false);
  const empty = count === 0;
  return (
    <div
      data-slot="list-group"
      className={cn(
        "flex min-w-0 flex-col line-b [&>[data-slot=list-row]:last-child]:border-b-0",
        className,
      )}
    >
      <div
        onClick={(event) => {
          if (!fromControl(event)) onToggle?.();
        }}
        onDragOver={(event) => {
          if (!dropActive) return;
          event.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={(event) => {
          if (event.currentTarget === event.target) setDragOver(false);
        }}
        onDrop={(event) => {
          if (!dropActive) return;
          event.preventDefault();
          setDragOver(false);
          onDropItem?.();
        }}
        className={cn(
          "flex h-row min-w-0 shrink-0 select-none items-center gap-2 px-2 text-normal font-strong text-fg outline-none pointer-coarse:h-touch",
          open && children && !empty && "line-b",
          onToggle && "cursor-pointer hover:bg-hover",
          dragOver && dropActive && "bg-selected text-selected-fg",
        )}
      >
        {leading}
        {/* The buttons beside it can't sit inside a button, so the name is
            the button. A click anywhere on the bar still opens it. */}
        <span
          role={onToggle ? "button" : undefined}
          tabIndex={onToggle ? 0 : undefined}
          aria-expanded={onToggle ? open : undefined}
          onKeyDown={(event) => {
            if (!onToggle || event.target !== event.currentTarget) return;
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              onToggle();
            }
          }}
          className="flex h-full min-w-0 flex-1 items-center gap-2"
        >
          {onToggle && (
            <ChevronRightIcon
              className={cn(
                "size-icon shrink-0 text-fg-dim",
                open && "rotate-90",
              )}
            />
          )}
          {icon && (
            <span className="flex shrink-0 text-fg-dim [&_svg]:size-icon">
              {icon}
            </span>
          )}
          <span className="min-w-0 flex-1 truncate">{title}</span>
          {count !== undefined && (
            <span className="shrink-0 font-normal tabular-nums text-fg-dim">
              {count}
            </span>
          )}
        </span>
        {actions && (
          <span className="flex shrink-0 items-center font-normal">
            {actions}
          </span>
        )}
      </div>
      {open && children}
    </div>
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
        "flex h-row min-w-0 cursor-pointer items-center gap-2 px-3 text-start text-normal text-fg outline-none hover:bg-hover focus-visible:bg-hover pointer-coarse:h-touch",
        className,
      )}
    >
      {children}
    </div>
  );
}

/** An icon button in a row, always visible. */
export function ListRowAction({
  label,
  tone = "default",
  className,
  children,
  ...rest
}: {
  label: string;
  tone?: "default" | "brand" | "destructive";
  className?: string;
  children: React.ReactNode;
} & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "children"> & {
    ref?: React.Ref<HTMLButtonElement>;
  }) {
  return (
    <IconButton
      label={label}
      {...rest}
      onDoubleClick={(event) => event.stopPropagation()}
      className={cn(
        "group-data-selected:text-selected-fg",
        tone === "brand" && "text-link hover:text-link",
        tone === "destructive" && "hover:text-error",
        className,
      )}
    >
      {children}
    </IconButton>
  );
}

/** An individual list item with secondary content beneath its row. */
export function ListCard({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      data-slot="list-card"
      className={cn(
        "min-w-0 overflow-hidden rounded-card line-box bg-content [&>[data-slot=list-row]:last-child]:border-b-0",
        className,
      )}
      {...props}
    />
  );
}
