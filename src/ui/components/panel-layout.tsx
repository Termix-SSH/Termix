import { RefreshIcon } from "@/components/spinner";
/* eslint-disable react-refresh/only-export-components */
import { Children, Fragment, isValidElement } from "react";
import type React from "react";
import {
  AppsIcon,
  ArrowLeftIcon,
  ColumnsIcon,
  ListUnorderedIcon,
  RowsIcon,
} from "@/components/icons";
import { useTranslation } from "react-i18next";
import { cn } from "@/lib/utils";
import { Separator } from "@/components/separator";
import { DocsLink } from "@/components/docs-link";
import { useInCard } from "@/components/card";
import { Select } from "@/components/select";
import {
  AddButton,
  Button,
  ButtonGroup,
  IconButton,
} from "@/components/button";
import { SearchBox } from "@/components/search-box";

/** One spacing rhythm for every panel and tab. */
export const PANEL = {
  body: "p-3",
  section: "flex flex-col gap-3 py-3",
  gap: "gap-2",
  band: "px-3 py-2",
  cardHead: "px-3 py-2",
  header: "h-action-row pointer-coarse:h-touch",
} as const;

/** Makes every control in a toolbar row the same 32px height. */
export const TOOLBAR_FIT =
  "[&_[data-slot=button][data-size=sm]]:h-control [&_[data-slot=button][data-size=xs]]:h-control [&_[data-slot=button][data-size=icon-sm]]:size-control [&_[data-slot=button][data-size=icon-xs]]:size-control [&_[data-slot=input]]:h-control [&_[data-slot=select-trigger]]:h-control";

/** A small unlabelled select for toolbar rows, as tall as the other controls. */
export function ToolbarSelect<T extends string>({
  value,
  onChange,
  options,
  label,
  disabled,
  className,
  contentClassName,
}: {
  value: T;
  onChange: (value: NoInfer<T>) => void;
  options: { value: NoInfer<T>; label: string }[];
  /** Read by screen readers, since the select has no visible label. */
  label: string;
  disabled?: boolean;
  className?: string;
  /** For menus opened over layers above z-50. */
  contentClassName?: string;
}) {
  return (
    <Select
      value={value}
      onValueChange={(next) => onChange(next as T)}
      disabled={disabled}
      aria-label={label}
      options={options}
      className={cn("w-auto shrink-0", className)}
      contentClassName={contentClassName}
    />
  );
}

/** A toolbar row for controls outside the PanelShell toolbar slot. */
export function ToolbarBand({
  className,
  children,
}: {
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div
      data-slot="toolbar-band"
      className={cn(
        "flex shrink-0 flex-wrap items-center gap-2 border-b border-line",
        PANEL.band,
        TOOLBAR_FIT,
        className,
      )}
    >
      {children}
    </div>
  );
}

export type PanelViewMode = "grid" | "list";
export type PanelDensity = "comfortable" | "compact";

/** Cards per row. "auto" fits as many as the pane has room for. */
export type GridSize = "auto" | "1" | "2" | "3" | "4" | "5" | "6";

export const GRID_SIZES: readonly GridSize[] = [
  "auto",
  "1",
  "2",
  "3",
  "4",
  "5",
  "6",
];

// Sized off the pane's own width, not the window. Cards keep a min width,
// so narrow panes drop columns on their own.
export function gridSizeStyle(
  size: GridSize,
  minCardWidth = 320,
  gap = "var(--tmx-space-2)",
): React.CSSProperties {
  if (size === "auto") {
    return {
      gridTemplateColumns: `repeat(auto-fill, minmax(min(100%, ${minCardWidth}px), 1fr))`,
    };
  }
  const n = Number(size);
  return {
    gridTemplateColumns: `repeat(auto-fill, minmax(max(min(100%, var(--tmx-list)), calc((100% - ${n - 1} * ${gap}) / ${n} - var(--tmx-line-width) / 2)), 1fr))`,
  };
}

/** The header, toolbar band and body every tab and panel draws. */
export function PanelShell({
  chrome = true,
  icon,
  title,
  status,
  leading,
  actions,
  toolbar,
  tabs,
  footer,
  scroll = true,
  docs,
  className,
  children,
}: {
  /** False inside a sidebar, which draws its own header. */
  chrome?: boolean;
  icon?: React.ReactNode;
  title?: React.ReactNode;
  /** Short caption beside the title, like "12 of 18 running". */
  status?: React.ReactNode;
  /** Sits before the title, usually a BackButton. */
  leading?: React.ReactNode;
  actions?: React.ReactNode;
  toolbar?: React.ReactNode;
  /** A row of view tabs (a button group) in place of a toolbar. */
  tabs?: React.ReactNode;
  /** A bar pinned under the body, like Cancel and Save. */
  footer?: React.ReactNode;
  /** False when the body scrolls itself. */
  scroll?: boolean;
  /** Docs URL for this screen, shown as a book icon in the header. */
  docs?: string | null;
  className?: string;
  children: React.ReactNode;
}) {
  const body = (
    <div
      className={cn(
        "flex min-h-0 flex-1 flex-col",
        scroll && "overflow-y-auto thin-scrollbar",
        className,
      )}
    >
      {children}
    </div>
  );

  const bands = (
    <>
      {tabs && (
        <div
          className={`flex shrink-0 items-center border-b border-line ${PANEL.band} ${TOOLBAR_FIT}`}
        >
          {tabs}
        </div>
      )}
      {toolbar && (
        <div
          className={`flex shrink-0 items-center gap-2 border-b border-line ${PANEL.band} ${TOOLBAR_FIT}`}
        >
          {toolbar}
        </div>
      )}
    </>
  );

  const foot = footer && (
    <div
      className={`flex shrink-0 items-center gap-2 border-t border-line px-3 py-2 ${TOOLBAR_FIT}`}
    >
      {footer}
    </div>
  );

  if (!chrome) {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        {bands}
        {body}
        {foot}
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-content">
      <header
        className={`flex ${PANEL.header} shrink-0 flex-row items-center border-b border-line`}
      >
        {leading && (
          <div className="flex shrink-0 items-center pl-2">{leading}</div>
        )}
        <div className="flex min-w-0 flex-1 items-center gap-2 px-3">
          {icon && <span className="shrink-0 text-link">{icon}</span>}
          <span className="peer/title truncate text-medium font-strong has-[>[data-slot=segmented]]:overflow-x-auto">
            {title}
          </span>
          {status && (
            <>
              <Separator
                orientation="vertical"
                className="h-4 data-[orientation=vertical]:self-center max-sm:hidden"
              />
              <span className="truncate text-small font-strong text-fg-dim peer-has-[>[data-slot=segmented]]/title:flex-1 max-sm:hidden">
                {status}
              </span>
            </>
          )}
        </div>
        {(actions || docs) && (
          <div className="flex shrink-0 items-center gap-1 px-2">
            {actions}
            {docs && <DocsLink href={docs} variant="icon" />}
          </div>
        )}
      </header>
      {bands}
      {body}
      {foot}
    </div>
  );
}

/** Square back button sized for the PanelShell header. */
export function BackButton({
  onClick,
  label,
  className,
}: {
  onClick: () => void;
  label?: string;
  className?: string;
}) {
  const { t } = useTranslation();
  return (
    <Button
      variant="ghost"
      onClick={onClick}
      className={cn("shrink-0 px-2", className)}
    >
      <ArrowLeftIcon />
      {label ?? t("common.back")}
    </Button>
  );
}

/** Search box sized to match toolbar buttons. Esc clears it. */
/** The refresh button panel headers show, spinning while it loads. */
export function RefreshButton({
  onClick,
  loading = false,
  disabled,
  label,
  className,
}: {
  onClick: () => void;
  loading?: boolean;
  disabled?: boolean;
  label?: string;
  className?: string;
}) {
  const { t } = useTranslation();
  const text = label ?? t("common.refresh");
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled ?? loading}
      title={text}
      aria-label={text}
      className={cn(
        "flex size-control shrink-0 items-center justify-center text-link hover:bg-hover disabled:opacity-60",
        className,
      )}
    >
      <RefreshIcon busy={Boolean(loading)} className="size-4" />
    </button>
  );
}

/**
 * A sidebar panel's toolbar on one row: search, the panel's own icon
 * buttons, then an icon only add button. On a full page the labeled add
 * button comes first, like every other action row. `below` holds anything that needs
 * its own line, like a target picker.
 */
export function PanelToolbar({
  search,
  onSearchChange,
  searchPlaceholder,
  onAdd,
  addLabel,
  addText = false,
  children,
  below,
  className,
}: {
  search: string;
  onSearchChange: (next: string) => void;
  searchPlaceholder?: string;
  /** Shows the add button. */
  onAdd?: () => void;
  addLabel?: string;
  /** The main add button with its label, for a full page; icon only beside a terminal. */
  addText?: boolean;
  /** Icon buttons and menus, between search and add. */
  children?: React.ReactNode;
  below?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      data-panel-toolbar=""
      className={cn(
        "flex shrink-0 flex-col gap-2 border-b border-line px-3 py-2",
        TOOLBAR_FIT,
        className,
      )}
    >
      <div className="flex min-w-0 items-center gap-1">
        {onAdd && addText && (
          <AddButton
            variant="primary"
            label={addLabel}
            onClick={onAdd}
            className="mr-1"
          />
        )}
        <SearchBox
          value={search}
          onChange={onSearchChange}
          placeholder={searchPlaceholder}
          className="flex-1"
        />
        {children}
        {onAdd && !addText && (
          <AddButton compact label={addLabel} onClick={onAdd} />
        )}
      </div>
      {below}
    </div>
  );
}

/** A one choice control; the shared ButtonGroup under its older name. */
export function Segmented<T extends string>({
  value,
  onChange,
  options,
  label,
  className,
}: {
  value: T;
  onChange: (next: T) => void;
  options: readonly {
    value: NoInfer<T>;
    label: string;
    icon?: React.ReactNode;
    count?: number;
    title?: string;
  }[];
  label?: string;
  className?: string;
}) {
  return (
    <ButtonGroup
      value={value}
      onChange={onChange}
      items={options}
      label={label}
      className={className}
    />
  );
}

/** Grid or list, plus the compact rows toggle and the cards per row picker. */
export function ViewToggle({
  view,
  onView,
  density,
  onDensity,
  columns,
  onColumns,
}: {
  view: PanelViewMode;
  onView: (next: PanelViewMode) => void;
  density?: PanelDensity;
  onDensity?: (next: PanelDensity) => void;
  /** Cards per row in grid view. Pass with onColumns to show the picker. */
  columns?: GridSize;
  onColumns?: (next: GridSize) => void;
}) {
  const { t } = useTranslation();
  const toggle = (
    <div data-slot="view-toggle" className="flex items-center gap-1">
      <ButtonGroup
        value={view}
        onChange={onView}
        label={t("panel.view")}
        items={[
          {
            value: "grid",
            label: t("panel.gridView"),
            icon: <AppsIcon />,
            iconOnly: true,
          },
          {
            value: "list",
            label: t("panel.listView"),
            icon: <ListUnorderedIcon />,
            iconOnly: true,
          },
        ]}
      />
      {density && onDensity && (
        <IconButton
          label={
            density === "compact"
              ? t("panel.comfortableRows")
              : t("panel.compactRows")
          }
          aria-pressed={density === "compact"}
          onClick={() =>
            onDensity(density === "compact" ? "comfortable" : "compact")
          }
        >
          <RowsIcon />
        </IconButton>
      )}
    </div>
  );

  if (!columns || !onColumns || view !== "grid") return toggle;

  return (
    <div className="flex items-center gap-2">
      <Select
        value={columns}
        onValueChange={(v) => onColumns(v as GridSize)}
        title={t("panel.columns.title")}
        aria-label={t("panel.columns.title")}
        icon={<ColumnsIcon />}
        className="w-auto"
        options={GRID_SIZES.map((size) => ({
          value: size,
          label:
            size === "auto"
              ? t("panel.columns.auto")
              : t("panel.columns.count", { count: Number(size) }),
        }))}
      />
      {toggle}
    </div>
  );
}

/**
 * A run of peer facts with a rule between each pair, like "12 online | 40
 * hosts". Never wraps; a fact that does not fit is truncated.
 */
/** Children with fragments opened up, so each fact gets its own divider. */
function flattenFacts(children: React.ReactNode): React.ReactNode[] {
  return Children.toArray(children).flatMap((child) =>
    isValidElement<{ children?: React.ReactNode }>(child) &&
    child.type === Fragment
      ? flattenFacts(child.props.children)
      : [child],
  );
}

export function Facts({
  className,
  children,
}: {
  className?: string;
  children: React.ReactNode;
}) {
  const items = flattenFacts(children);
  if (items.length === 0) return null;

  return (
    <span className={cn("flex min-w-0 items-center gap-2", className)}>
      {items.map((child, i) => (
        <Fragment key={i}>
          {i > 0 && (
            <span aria-hidden className="shrink-0 text-fg-dim">
              |
            </span>
          )}
          <span className="min-w-0 truncate">{child}</span>
        </Fragment>
      ))}
    </span>
  );
}

/** Section label with a rule running to the edge. */
export function GroupHeading({
  title,
  count,
  action,
  plain,
  className,
}: {
  title: string;
  count?: number;
  action?: React.ReactNode;
  /** No rule after the title. The default inside a card. */
  plain?: boolean;
  className?: string;
}) {
  const inCard = useInCard();
  const noRule = plain ?? inCard;
  return (
    <div className={cn("flex items-center gap-2", className)}>
      <span className="text-small font-strong text-fg-dim">{title}</span>
      {count !== undefined && (
        <span className="text-small tabular-nums text-fg-dim">{count}</span>
      )}
      {noRule ? <div className="flex-1" /> : <div className="line-t flex-1" />}
      {action}
    </div>
  );
}
