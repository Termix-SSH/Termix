import { useId, useState } from "react";
import type React from "react";
import { ChevronRightIcon, PlusIcon, TrashIcon } from "@/components/icons";
import { useTranslation } from "react-i18next";
import { cn } from "@/lib/utils";
import { Button } from "@/components/button";
import { useStatusColorScheme } from "@/hooks/use-status-color-scheme";

export type ListRowTone =
  "brand" | "muted" | "success" | "warning" | "destructive" | "none";

const STRIPE: Record<ListRowTone, string> = {
  brand: "bg-accent",
  muted: "bg-hover",
  success: "bg-ok",
  warning: "bg-warn",
  destructive: "bg-error",
  none: "bg-transparent",
};

// Accent scheme, like the host list: good is the accent, anything else is dim.
const ACCENT_STRIPE: Record<ListRowTone, string> = {
  brand: "bg-accent",
  muted: "bg-hover",
  success: "bg-accent",
  warning: "bg-hover",
  destructive: "bg-hover",
  none: "bg-transparent",
};

/** Scrolling list body. Rows sit flush, divided by their own borders. */
export function PanelList({
  empty,
  className,
  children,
}: {
  /** Shown instead of the rows when there are none. */
  empty?: React.ReactNode;
  className?: string;
  children?: React.ReactNode;
}) {
  const hasRows = Array.isArray(children)
    ? children.flat().some(Boolean)
    : Boolean(children);
  return (
    <div
      className={cn(
        "flex min-h-0 flex-1 flex-col overflow-y-auto thin-scrollbar",
        className,
      )}
    >
      {hasRows ? children : empty}
    </div>
  );
}

/**
 * One row in a sidebar list, drawn like the host list: a coloured stripe on
 * the left, a name with an optional line under it, and a row of action
 * buttons that opens under it on hover.
 */
export function ListRow({
  title,
  icon,
  badges,
  meta,
  tone = "brand",
  color,
  selected,
  active,
  dimmed,
  leading,
  trailing,
  actions,
  onClick,
  className,
  children,
  ...rest
}: {
  title: React.ReactNode;
  icon?: React.ReactNode;
  /** Small chips after the title. */
  badges?: React.ReactNode;
  /** Muted line under the title, like a description or Facts. */
  meta?: React.ReactNode;
  tone?: ListRowTone;
  /** A custom stripe colour, like a group's own colour. */
  color?: string;
  selected?: boolean;
  /** Keeps the tray open, like while its menu is showing. */
  active?: boolean;
  /** Title in dim text, like a session left running in the background. */
  dimmed?: boolean;
  /** Sits between the stripe and the text, like a drag handle. */
  leading?: React.ReactNode;
  /** Always visible on the right, like a switch. */
  trailing?: React.ReactNode;
  /** Buttons under the row that open on hover, like the host list. */
  actions?: React.ReactNode;
  onClick?: () => void;
  className?: string;
  /** Extra lines under the meta. */
  children?: React.ReactNode;
} & Omit<
  React.HTMLAttributes<HTMLDivElement>,
  "title" | "onClick" | "children"
>) {
  const stripes = useStatusColorScheme() === "status" ? STRIPE : ACCENT_STRIPE;
  const titleId = useId();
  // A button may not hold other buttons, so a clickable row with its own
  // buttons is a group named by its title. Enter and Space still open it.
  const holdsButtons = Boolean(actions || trailing);
  return (
    <div
      {...rest}
      role={onClick ? (holdsButtons ? "group" : "button") : rest.role}
      aria-labelledby={
        onClick && holdsButtons
          ? (rest["aria-labelledby"] ?? titleId)
          : rest["aria-labelledby"]
      }
      tabIndex={onClick ? 0 : rest.tabIndex}
      onClick={onClick}
      onKeyDown={(e) => {
        rest.onKeyDown?.(e);
        if (!onClick || e.defaultPrevented || e.target !== e.currentTarget)
          return;
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onClick();
        }
      }}
      data-selected={selected || undefined}
      className={cn(
        "group/row relative flex items-stretch select-none border-b border-line hover:bg-hover focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-focus",
        onClick && "cursor-pointer",
        selected ? "bg-selected hover:bg-selected" : active && "bg-hover",
        className,
      )}
    >
      <div
        className={cn(
          "w-1 shrink-0",
          selected ? "bg-accent" : !color && stripes[tone],
        )}
        style={color && !selected ? { backgroundColor: color } : undefined}
      />
      {leading}
      <div className="flex min-w-0 flex-1 flex-col gap-1 py-2 pl-2 pr-2">
        <div className="flex min-w-0 items-center gap-1">
          {icon && (
            <span className="flex shrink-0 text-fg-dim [&_svg]:size-3">
              {icon}
            </span>
          )}
          <span
            id={titleId}
            className={cn(
              "truncate text-normal font-strong",
              dimmed ? "text-fg-dim" : "text-fg",
            )}
          >
            {title}
          </span>
          {badges}
        </div>
        {meta && (
          <div className="min-w-0 truncate text-small text-fg-dim">{meta}</div>
        )}
        {children}
        {actions && (
          <div
            onClick={(e) => e.stopPropagation()}
            className={cn(
              "flex-wrap items-center gap-0 border-t border-line pt-1",
              active
                ? "flex"
                : "hidden group-hover/row:flex group-focus-within/row:flex pointer-coarse:flex",
            )}
          >
            {actions}
          </div>
        )}
      </div>
      {trailing && (
        <div className="flex shrink-0 items-center pr-2">{trailing}</div>
      )}
    </div>
  );
}

/** Square icon button for a ListRow tray. */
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
    <button
      type="button"
      title={label}
      aria-label={label}
      {...rest}
      className={cn(
        "flex size-6 items-center justify-center hover:bg-hover disabled:pointer-events-none disabled:opacity-40 [&_svg]:size-icon",
        tone === "brand"
          ? "text-accent hover:text-accent"
          : tone === "destructive"
            ? "text-fg-dim hover:text-error"
            : "text-fg-dim hover:text-fg",
        className,
      )}
    >
      {children}
    </button>
  );
}

/** Small uppercase chip for a ListRow's badges. */
export function ListBadge({
  tone = "muted",
  className,
  children,
}: {
  tone?: "muted" | "brand" | "warning" | "destructive" | "success";
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <span
      className={cn(
        "inline-flex w-fit shrink-0 items-center gap-1 border px-1 py-0 text-small [&_svg]:size-3",
        tone === "brand" && "border-accent bg-selected text-selected-fg",
        tone === "warning" && "border-line text-warn",
        tone === "destructive" && "border-error text-error",
        tone === "success" && "border-line text-ok",
        tone === "muted" && "border-line bg-hover text-fg-dim",
        className,
      )}
    >
      {children}
    </span>
  );
}

/** A collapsible group in a ListRow list, drawn like a host folder. */
export function ListRowFolder({
  name,
  icon,
  count,
  open,
  onToggle,
  actions,
  dropActive,
  onDropItem,
  emptyText,
  className,
  children,
}: {
  name: React.ReactNode;
  icon?: React.ReactNode;
  count?: number;
  open: boolean;
  onToggle: () => void;
  /** Shown on hover, usually a DropdownMenu trigger. */
  actions?: React.ReactNode;
  /** True while something is being dragged that could drop in here. */
  dropActive?: boolean;
  onDropItem?: () => void;
  emptyText?: React.ReactNode;
  className?: string;
  children?: React.ReactNode;
}) {
  const [dragOver, setDragOver] = useState(false);
  const empty = count === 0;
  return (
    <div className={cn("border-b border-line", className)}>
      <div
        role="button"
        tabIndex={0}
        aria-expanded={open}
        onClick={onToggle}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget) return;
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onToggle();
          }
        }}
        onDragOver={(e) => {
          if (!dropActive) return;
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={(e) => {
          if (e.currentTarget === e.target) setDragOver(false);
        }}
        onDrop={(e) => {
          if (!dropActive) return;
          e.preventDefault();
          setDragOver(false);
          onDropItem?.();
        }}
        className={cn(
          "group/folder flex w-full cursor-pointer select-none items-center gap-2 py-1 pl-2 pr-2 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-focus",
          open ? "bg-hover" : "hover:bg-hover",
          dragOver && dropActive && "bg-selected ring-1 ring-inset ring-focus",
        )}
      >
        <ChevronRightIcon
          className={cn("size-icon shrink-0 text-fg-dim", open && "rotate-90")}
        />
        {icon && (
          <span
            className={cn(
              "flex shrink-0 [&_svg]:size-4",
              open ? "text-accent" : "text-fg-dim",
            )}
          >
            {icon}
          </span>
        )}
        <span className="min-w-0 flex-1 truncate text-normal font-strong text-fg">
          {name}
        </span>
        {count !== undefined && (
          <span className="shrink-0 bg-hover px-1 py-0 text-small tabular-nums text-fg-dim">
            {count}
          </span>
        )}
        {actions && (
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex shrink-0 items-center opacity-0 focus-within:opacity-100 group-hover/folder:opacity-100 pointer-coarse:opacity-100 has-[[data-state=open]]:opacity-100"
          >
            {actions}
          </div>
        )}
      </div>
      {open && (
        <div className="ml-6 border-l border-t border-line border-t-line [&>*:last-child]:border-b-0">
          {empty && emptyText ? (
            <div className="px-3 py-2 text-small text-fg-dim">{emptyText}</div>
          ) : (
            children
          )}
        </div>
      )}
    </div>
  );
}

/** The one "add" button, placed beside a panel's search box. */
export function AddButton({
  label,
  compact,
  className,
  ...rest
}: {
  label?: string;
  /** Icon only, for tight toolbars. */
  compact?: boolean;
  className?: string;
} & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "children"> & {
    ref?: React.Ref<HTMLButtonElement>;
  }) {
  const { t } = useTranslation();
  const text = label ?? t("common.new");
  return (
    <Button
      data-add-button=""
      variant="outline"
      size={compact ? "icon" : "default"}
      title={text}
      aria-label={text}
      {...rest}
      className={cn(
        "shrink-0 border-accent text-link hover:bg-selected hover:text-link dark:border-accent dark:bg-transparent dark:hover:bg-selected",
        className,
      )}
    >
      {/* Whole pixels so the plus sits centered; the root font is 14px. */}
      <PlusIcon className="size-3" />
      {!compact && <span>{text}</span>}
    </Button>
  );
}

/** The one Save bar, for a PanelShell or InlineView footer. */
export function FormFooter({
  onCancel,
  onSave,
  saveLabel,
  cancelLabel,
  saving,
  dirty,
  status,
  disabled,
  onDelete,
  deleteLabel,
  extra,
  saveType = "button",
  form,
}: {
  onCancel?: () => void;
  onSave?: () => void;
  saveLabel?: string;
  cancelLabel?: string;
  saving?: boolean;
  /** Shows the unsaved changes note. */
  dirty?: boolean;
  /** Replaces the unsaved note, like an error count. */
  status?: React.ReactNode;
  disabled?: boolean;
  onDelete?: () => void;
  deleteLabel?: string;
  /** More buttons, placed before Save. */
  extra?: React.ReactNode;
  saveType?: "button" | "submit";
  /** Id of the form a submit Save belongs to. */
  form?: string;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex w-full min-w-0 items-center gap-2">
      {onDelete && (
        <Button
          variant="ghost"
          onClick={onDelete}
          disabled={saving}
          className="text-error hover:text-error"
        >
          <TrashIcon />
          {deleteLabel ?? t("common.delete")}
        </Button>
      )}
      <div className="min-w-0 flex-1 truncate text-small">
        {status ??
          (dirty && (
            <span className="text-warn">{t("common.unsavedChanges")}</span>
          ))}
      </div>
      {onCancel && (
        <Button variant="ghost" onClick={onCancel} disabled={saving}>
          {cancelLabel ?? t("common.cancel")}
        </Button>
      )}
      {extra}
      {(onSave || saveType === "submit") && (
        <Button
          type={saveType}
          form={form}
          variant="outline"
          onClick={onSave}
          disabled={disabled || saving}
          className="border-accent px-6 text-link hover:bg-selected hover:text-link dark:border-accent dark:bg-transparent dark:hover:bg-selected"
        >
          {saving ? t("common.saving") : (saveLabel ?? t("common.save"))}
        </Button>
      )}
    </div>
  );
}
