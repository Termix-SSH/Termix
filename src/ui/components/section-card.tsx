import { Badge } from "@/components/badge";
import { DefaultsOnly, HostDefaultBadge } from "@/lib/host-defaults-context";
import { createContext, useContext, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronDownIcon, ChevronRightIcon } from "@/components/icons";
import { DocsLink } from "@/components/docs-link";
import { RowLabelContext, useRowLabel } from "@/components/row-label";
import { useInSeamlessTile } from "@/components/tile-grid/context";
import type { DocsPage } from "@/lib/docs";
import { cn } from "@/lib/utils";
import type React from "react";

const InCardContext = createContext(false);

/**
 * The one form section: a rounded box in the frame color with a header
 * (title, actions, help button) and its rows under a line. Inside an edge
 * to edge tile layout the layout draws the lines, so the box is left out.
 */
export function SectionCard({
  title,
  icon,
  action,
  actions,
  help,
  footer,
  children,
  className,
  bodyClassName,
  rowId,
}: {
  title: React.ReactNode;
  icon?: React.ReactNode;
  /** Old name for actions. */
  action?: React.ReactNode;
  /** Buttons at the right of the header. */
  actions?: React.ReactNode;
  /** A docs page, shown as the help button in the header. */
  help?: { core?: DocsPage; href?: string | null; page?: string };
  /** A row under the body, like Save for this section alone. */
  footer?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  bodyClassName?: string;
  /** Lets settings search jump to this card. */
  rowId?: string;
}) {
  const tiled = useInSeamlessTile();
  const end = (
    <>
      {actions}
      {action}
      {help && <DocsLink {...help} />}
    </>
  );
  const hasEnd = Boolean(actions || action || help);
  return (
    <section
      data-tile-card=""
      data-slot="section-card"
      data-setting-row={rowId}
      className={cn(
        "flex min-w-0 flex-col",
        !tiled && "overflow-hidden rounded-card line-box bg-frame",
        className,
      )}
    >
      <div className="card-head flex h-row shrink-0 items-center gap-2 line-b px-3 pointer-coarse:h-touch">
        {icon && (
          <span className="flex shrink-0 text-fg-dim [&_svg]:size-icon">
            {icon}
          </span>
        )}
        <h2 className="min-w-0 flex-1 truncate text-normal font-strong text-fg">
          {title}
        </h2>
        {hasEnd && (
          <div className="flex shrink-0 items-center gap-1">{end}</div>
        )}
      </div>
      <InCardContext.Provider value>
        <div className={cn("flex flex-col gap-3 p-3", bodyClassName)}>
          {children}
        </div>
      </InCardContext.Provider>
      {footer && (
        <div className="flex shrink-0 items-center justify-end gap-2 line-t px-3 py-2">
          {footer}
        </div>
      )}
    </section>
  );
}

/**
 * Settings few people change, in their own block: a header you click to
 * open, then its rows on a color of their own. Inside a section card it
 * spans the card's full width on the content color; elsewhere it is its own
 * rounded box in the frame color. It stays in
 * the page while closed, so search can find a row inside and open it.
 */
export function AdvancedBlock({
  title,
  open: openProp,
  defaultOpen = false,
  onOpenChange,
  className,
  children,
}: {
  title?: React.ReactNode;
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  className?: string;
  children: React.ReactNode;
}) {
  const { t } = useTranslation();
  const inCard = useContext(InCardContext);
  const [own, setOwn] = useState(defaultOpen);
  const open = openProp ?? own;
  return (
    <details
      data-advanced=""
      data-slot="advanced-block"
      open={open}
      onToggle={(event) => {
        const next = event.currentTarget.open;
        if (next === open) return;
        if (openProp === undefined) setOwn(next);
        onOpenChange?.(next);
      }}
      className={cn(
        "flex flex-col",
        inCard
          ? "-mx-3 line-t line-b bg-content last:-mb-3 last:border-b-0"
          : "overflow-hidden rounded-card line-box bg-frame",
        className,
      )}
    >
      <summary className="flex h-row cursor-pointer list-none items-center gap-2 px-3 text-normal font-strong text-fg hover:bg-hover pointer-coarse:h-touch [&::-webkit-details-marker]:hidden [&_svg]:size-icon [&_svg]:text-fg-dim">
        {open ? <ChevronDownIcon /> : <ChevronRightIcon />}
        {title ?? t("settings.advanced")}
      </summary>
      <div className="flex flex-col gap-3 line-t p-3">{children}</div>
    </details>
  );
}

/**
 * Sections side by side on a wide screen: the main ones at the left and
 * extras at the right. One column when narrow.
 */
export function SectionColumns({
  side,
  className,
  children,
}: {
  /** The right column, like extras and tools. */
  side?: React.ReactNode;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div data-slot="section-columns" className={cn("@container", className)}>
      <div className="flex flex-col gap-3 @5xl:grid @5xl:grid-cols-5 @5xl:items-start">
        <div className="flex min-w-0 flex-col gap-3 @5xl:col-span-3">
          {children}
        </div>
        {side && (
          <div className="flex min-w-0 flex-col gap-3 @5xl:col-span-2">
            {side}
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * One setting in a section card: the label in the label column, the
 * control beside it and the description under the control.
 */
export function SettingRow({
  label,
  badge,
  description,
  defaultKey,
  rowId,
  children,
}: {
  label: string;
  badge?: string;
  description?: React.ReactNode;
  /**
   * In the host editor, the host default this row edits: a plugin's own
   * field key, or "core.<key>". Shows where the value comes from.
   */
  defaultKey?: string;
  /** Lets settings search jump to this row. */
  rowId?: string;
  children: React.ReactNode;
}) {
  const labelId = useId();
  return (
    <DefaultsOnly settingKey={defaultKey ?? ""}>
      <div
        data-field-label={label}
        data-setting-row={rowId ?? ""}
        data-slot="form-row"
        className="@container"
      >
        <div className="flex flex-col gap-1 @md:flex-row @md:gap-3">
          <span
            id={labelId}
            className="text-normal text-fg @md:flex @md:min-h-control @md:w-form-label @md:shrink-0 @md:items-center @md:justify-end @md:self-start @md:text-right @md:text-fg-dim"
          >
            {label}
          </span>
          <div className="flex min-w-0 flex-1 flex-col gap-1 @md:max-w-form-width">
            <div className="flex min-h-control flex-wrap items-center gap-2">
              <RowLabelContext.Provider value={labelId}>
                {children}
              </RowLabelContext.Provider>
              {badge && <Badge variant="warn">{badge}</Badge>}
              {defaultKey && <HostDefaultBadge settingKey={defaultKey} />}
            </div>
            {description && (
              <span className="text-small text-fg-dim">{description}</span>
            )}
          </div>
        </div>
      </div>
    </DefaultsOnly>
  );
}

export function FakeSwitch({
  defaultChecked = false,
  disabled = false,
  checked,
  onChange,
  "aria-label": ariaLabel,
}: {
  defaultChecked?: boolean;
  disabled?: boolean;
  checked?: boolean;
  onChange?: (v: boolean) => void;
  "aria-label"?: string;
}) {
  const rowLabel = useRowLabel({ "aria-label": ariaLabel });
  const [internalOn, setInternalOn] = useState(defaultChecked);
  const on = checked !== undefined ? checked : internalOn;
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={ariaLabel}
      aria-labelledby={rowLabel}
      disabled={disabled}
      onClick={() => {
        const next = !on;
        if (checked === undefined) setInternalOn(next);
        onChange?.(next);
      }}
      data-state={on ? "checked" : "unchecked"}
      className="inline-flex h-icon w-control shrink-0 cursor-pointer items-center rounded-pill line-box bg-hover outline-none focus-visible:border-focus disabled:cursor-not-allowed data-[state=checked]:border-accent data-[state=checked]:bg-accent"
    >
      <span
        data-state={on ? "checked" : "unchecked"}
        className="pointer-events-none block aspect-square h-full scale-75 rounded-pill bg-fg-dim data-[state=checked]:ml-auto data-[state=checked]:bg-accent-fg"
      />
    </button>
  );
}
