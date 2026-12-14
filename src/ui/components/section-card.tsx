import { DefaultsOnly, HostDefaultBadge } from "@/lib/host-defaults-context";
import { createContext, useContext, useId, useState } from "react";
import { RowLabelContext, useRowLabel } from "@/components/row-label";
import { useInSeamlessTile } from "@/components/tile-grid/context";
import { cn } from "@/lib/utils";
import type React from "react";

/**
 * Set by the new editors (Edit host and the host defaults page): sections
 * draw as a heading and form rows with no box around them.
 */
export const FlatSectionsContext = createContext(false);

export function SectionCard({
  title,
  icon,
  action,
  children,
  className,
  rowId,
}: {
  title: string;
  icon: React.ReactNode;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  /** Lets settings search jump to this card. */
  rowId?: string;
}) {
  // Inside an edge to edge tile layout the layout draws the lines.
  const tiled = useInSeamlessTile();
  const flat = useContext(FlatSectionsContext);
  if (flat) {
    return (
      <section
        data-setting-row={rowId}
        data-slot="section"
        className={cn("flex flex-col gap-3", className)}
      >
        <div className="flex min-h-control items-center gap-2">
          <h2 className="min-w-0 flex-1 text-normal font-strong text-fg">
            {title}
          </h2>
          {action && <div className="flex shrink-0 gap-2">{action}</div>}
        </div>
        <div className="flex flex-col gap-3">{children}</div>
      </section>
    );
  }
  return (
    <div
      data-tile-card=""
      data-setting-row={rowId}
      className={cn(
        "flex flex-col overflow-hidden",
        !tiled && "border border-border",
        className,
      )}
    >
      <div className="flex shrink-0 items-center gap-2 border-b border-border px-3 py-1.5">
        <span className="flex text-muted-foreground [&_svg]:size-3">
          {icon}
        </span>
        <span className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground flex-1">
          {title}
        </span>
        {action && <div className="ml-auto">{action}</div>}
      </div>
      <div className="px-3 py-1">{children}</div>
    </div>
  );
}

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
  const flat = useContext(FlatSectionsContext);
  if (flat) {
    return (
      <DefaultsOnly settingKey={defaultKey ?? ""}>
        <div
          data-field-label={label}
          data-setting-row={rowId ?? ""}
          className="flex items-start gap-3"
        >
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <div className="flex min-h-control flex-wrap items-center gap-2">
              <span id={labelId} className="text-normal text-fg">
                {label}
              </span>
              {badge && (
                <span className="text-small text-warning">{badge}</span>
              )}
              {defaultKey && <HostDefaultBadge settingKey={defaultKey} />}
            </div>
            {description && (
              <span className="text-small text-fg-dim">{description}</span>
            )}
          </div>
          <div className="flex min-h-control shrink-0 items-center">
            <RowLabelContext.Provider value={labelId}>
              {children}
            </RowLabelContext.Provider>
          </div>
        </div>
      </DefaultsOnly>
    );
  }
  return (
    <DefaultsOnly settingKey={defaultKey ?? ""}>
      {/* In a gap-4 form stack the gap already spaces the row, so its own
          padding and divider would double up. */}
      <div
        data-field-label={label}
        data-setting-row={rowId ?? ""}
        className="flex items-center justify-between gap-3 py-3 border-b border-border last:border-0 [.gap-4>&]:py-0 [.gap-4>&]:border-0"
      >
        <div className="flex flex-col gap-0.5 min-w-0 flex-1">
          <div className="flex items-center gap-1.5 flex-wrap">
            <span id={labelId} className="text-sm font-medium leading-snug">
              {label}
            </span>
            {badge && (
              <span className="text-[10px] font-bold text-warning border border-warning/40 px-1 shrink-0">
                {badge}
              </span>
            )}
            {defaultKey && <HostDefaultBadge settingKey={defaultKey} />}
          </div>
          {description && (
            <span className="text-xs text-muted-foreground leading-snug">
              {description}
            </span>
          )}
        </div>
        <div className="shrink-0">
          <RowLabelContext.Provider value={labelId}>
            {children}
          </RowLabelContext.Provider>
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
