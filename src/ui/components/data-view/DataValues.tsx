import type { CSSProperties, ReactNode } from "react";
import { hasPluginIcon, PluginIcon } from "@/plugin-frame/frame-plugin-icon";
import { cn } from "@/lib/utils";
import type { DataBar, DataStat, DataTone, DataValue } from "./data-value";

/**
 * "row": items side by side, each a small column (host rows). "stack": one
 * item per line across the full width (widgets, cards). "inline": label, bar
 * and value on one line (toolbars).
 */
export type DataLayout = "row" | "stack" | "inline";

const TEXT: Record<DataTone, string> = {
  default: "text-fg",
  good: "text-ok",
  warn: "text-warn",
  bad: "text-error",
  muted: "text-fg-dim",
};

const FILL: Record<DataTone, string> = {
  default: "bg-accent",
  good: "bg-ok",
  warn: "bg-warn",
  bad: "bg-error",
  muted: "bg-hover",
};

const BADGE: Record<DataTone, string> = {
  default: "border-line text-fg",
  good: "border-line text-ok",
  warn: "border-line text-warn",
  bad: "border-error text-error",
  muted: "border-line text-fg-dim",
};

/** A plugin's color, mixed with the theme so it reads on light and dark. */
function colorStyle(
  color: string | undefined,
  variant: "outline" | "filled" | "icon" | "text" = "outline",
): CSSProperties | undefined {
  if (!color) return undefined;
  if (variant === "filled") {
    return {
      backgroundColor: `color-mix(in oklab, ${color} 85%, var(--tmx-fg))`,
      borderColor: "transparent",
      color: "var(--tmx-content)",
    };
  }
  const text = `color-mix(in oklab, ${color} 75%, var(--tmx-fg))`;
  if (variant === "text" || variant === "icon") return { color: text };
  return {
    color: text,
    borderColor: `color-mix(in oklab, ${color} 45%, transparent)`,
    backgroundColor: `color-mix(in oklab, ${color} 12%, transparent)`,
  };
}

function ValueIcon({ name }: { name?: string }) {
  return name && hasPluginIcon(name) ? (
    <PluginIcon name={name} className="size-3 shrink-0" aria-hidden />
  ) : null;
}

export type IconGlyphSize = "compact" | "large";

type IconValue = Extract<DataValue, { shape: "icon" }>;

/** A host's leading icon: a picture, a Lucide icon or a few letters. */
export function IconGlyph({
  value,
  size = "compact",
  className,
}: {
  value: IconValue;
  size?: IconGlyphSize;
  className?: string;
}) {
  const large = size === "large";
  const iconName =
    value.icon && hasPluginIcon(value.icon) ? value.icon : undefined;
  const cornerName =
    value.corner?.icon && hasPluginIcon(value.corner.icon)
      ? value.corner.icon
      : undefined;
  const corner = value.corner;
  return (
    <span
      className={cn(
        "relative inline-flex shrink-0 items-center justify-center",
        large ? "size-control" : "size-4",
        !value.color && !value.image && "text-fg-dim",
        className,
      )}
      style={value.image ? undefined : colorStyle(value.color, "icon")}
      title={value.tooltip}
      data-data-icon
    >
      {value.image ? (
        <img
          src={value.image}
          alt=""
          draggable={false}
          className="size-full object-contain"
        />
      ) : iconName ? (
        <PluginIcon
          name={iconName}
          className={large ? "size-icon" : "size-icon"}
          aria-hidden
        />
      ) : (
        <span
          className={cn("font-strong", large ? "text-small" : "text-small")}
        >
          {value.text}
        </span>
      )}
      {corner && (
        <span
          className={cn(
            "absolute inline-flex items-center justify-center rounded-pill bg-content",
            large ? "size-3" : "size-2",
            !corner.color && TEXT[corner.tone ?? "default"],
          )}
          style={colorStyle(corner.color, "icon")}
          aria-hidden
        >
          {cornerName ? (
            <PluginIcon name={cornerName} className="size-full" />
          ) : (
            <span
              className={cn(
                "size-[70%] rounded-pill",
                corner.color ? "bg-current" : FILL[corner.tone ?? "default"],
              )}
            />
          )}
        </span>
      )}
      {value.tooltip && <span className="sr-only">{value.tooltip}</span>}
    </span>
  );
}

/** Bars with no tone of their own warn from 70% and turn bad from 90%. */
function barTone(item: DataBar): DataTone {
  if (item.tone) return item.tone;
  if (item.value === null) return "muted";
  if (item.value >= 0.9) return "bad";
  if (item.value >= 0.7) return "warn";
  return "default";
}

function percent(value: number | null): string {
  return value === null ? "-" : `${Math.round(value * 100)}%`;
}

function Bar({ item, layout }: { item: DataBar; layout: DataLayout }) {
  const tone = barTone(item);
  const width = `${Math.round((item.value ?? 0) * 100)}%`;
  const valueText = tone === "default" ? "text-accent" : TEXT[tone];
  if (layout === "inline") {
    return (
      <div className="flex items-center gap-1 px-1" data-data-bar>
        <span className="shrink-0 whitespace-nowrap text-small font-strong text-fg-dim">
          {item.label}
        </span>
        <div className="h-2 w-touch shrink-0 overflow-hidden bg-hover">
          {item.value !== null && (
            <div className={cn("h-full", FILL[tone])} style={{ width }} />
          )}
        </div>
        {/* Left aligned so the value stays by its own bar, not the next label. */}
        <span
          className="w-control shrink-0 text-left text-small tabular-nums text-fg-dim"
          data-data-bar-value
        >
          {item.value === null ? "--" : percent(item.value)}
        </span>
      </div>
    );
  }
  if (layout === "stack") {
    return (
      <div className="flex flex-col gap-1" data-data-bar>
        <div className="flex justify-between gap-2 text-small text-fg-dim">
          <span className="truncate">{item.label}</span>
          <span className="shrink-0 text-right">
            {item.value === null ? "N/A" : percent(item.value)}
            {item.detail && (
              <span className="ml-1 opacity-60">{item.detail}</span>
            )}
          </span>
        </div>
        <div className="h-1 overflow-hidden bg-hover">
          <div className={cn("h-full", FILL[tone])} style={{ width }} />
        </div>
      </div>
    );
  }
  return (
    <div
      className="flex min-w-short-field shrink-0 flex-col gap-1"
      title={item.detail}
      data-data-bar
    >
      <div className="flex items-center justify-between gap-1 whitespace-nowrap">
        <span className="text-small text-fg-dim">{item.label}</span>
        <span className={cn("text-small font-strong", valueText)}>
          {percent(item.value)}
        </span>
      </div>
      <div className="h-1 w-full bg-hover">
        <div className={cn("h-full", FILL[tone])} style={{ width }} />
      </div>
    </div>
  );
}

function statText(item: DataStat): string {
  if (item.value === null || item.value === "") return "-";
  return item.unit ? `${item.value} ${item.unit}` : String(item.value);
}

function Stat({ item, layout }: { item: DataStat; layout: DataLayout }) {
  const tone = TEXT[item.tone ?? "default"];
  if (layout === "stack") {
    return (
      <div
        className="flex justify-between gap-2 text-small"
        title={item.tooltip}
        data-data-stat
      >
        <span className="shrink-0 text-fg-dim">{item.label}</span>
        <span className={cn("truncate text-right", tone)}>
          {statText(item)}
        </span>
      </div>
    );
  }
  if (layout === "inline") {
    return (
      <span
        className="flex items-center gap-1 px-1 text-small"
        title={item.tooltip}
        data-data-stat
      >
        <span className="text-fg-dim">{item.label}</span>
        <span className={cn("tabular-nums", tone)}>{statText(item)}</span>
      </span>
    );
  }
  return (
    <div
      className="flex min-w-short-field max-w-compact-list shrink-0 flex-col gap-1"
      title={item.tooltip}
      data-data-stat
    >
      <span className="truncate text-small text-fg-dim">{item.label}</span>
      <span className={cn("truncate text-small font-strong", tone)}>
        {statText(item)}
      </span>
    </div>
  );
}

function Clickable({
  actionId,
  onAction,
  className,
  title,
  style,
  children,
}: {
  actionId?: string;
  onAction?: (actionId: string) => void;
  className: string;
  title?: string;
  style?: CSSProperties;
  children: ReactNode;
}) {
  if (actionId && onAction) {
    return (
      <button
        type="button"
        className={cn(className, "cursor-pointer hover:opacity-80")}
        title={title}
        style={style}
        onClick={(event) => {
          event.stopPropagation();
          onAction(actionId);
        }}
      >
        {children}
      </button>
    );
  }
  return (
    <span className={className} title={title} style={style}>
      {children}
    </span>
  );
}

function Part({
  value,
  layout,
  onAction,
}: {
  value: DataValue;
  layout: DataLayout;
  onAction?: (actionId: string) => void;
}) {
  switch (value.shape) {
    case "bars":
      return (
        <>
          {value.items.map((item, index) => (
            <Bar key={`${item.label}-${index}`} item={item} layout={layout} />
          ))}
        </>
      );
    case "stat":
      return (
        <>
          {value.items.map((item, index) => (
            <Stat key={`${item.label}-${index}`} item={item} layout={layout} />
          ))}
        </>
      );
    case "badge": {
      const variant = value.variant ?? "outline";
      const iconOnly = variant === "icon" && !!value.icon;
      return (
        <Clickable
          actionId={value.actionId}
          onAction={onAction}
          title={value.tooltip ?? (iconOnly ? value.label : undefined)}
          style={colorStyle(value.color, iconOnly ? "icon" : variant)}
          className={cn(
            "inline-flex shrink-0 items-center gap-1 text-small font-strong",
            iconOnly ? "px-0" : "border px-1 py-0",
            !value.color &&
              (iconOnly
                ? TEXT[value.tone ?? "default"]
                : BADGE[value.tone ?? "default"]),
          )}
        >
          <ValueIcon name={value.icon} />
          {iconOnly ? (
            <span className="sr-only" data-data-badge={value.tone ?? "default"}>
              {value.label}
            </span>
          ) : (
            <span data-data-badge={value.tone ?? "default"}>{value.label}</span>
          )}
        </Clickable>
      );
    }
    case "dot":
      return (
        <span
          className={cn(
            "inline-block size-2 shrink-0 rounded-pill",
            FILL[value.tone],
          )}
          title={value.label || undefined}
          aria-label={value.label || undefined}
          data-data-dot={value.tone}
        />
      );
    case "text":
      return (
        <Clickable
          actionId={value.actionId}
          onAction={onAction}
          title={value.tooltip}
          style={colorStyle(value.color, "text")}
          className={cn(
            "inline-flex min-w-0 items-center gap-1 truncate text-small",
            !value.color && TEXT[value.tone ?? "muted"],
          )}
        >
          <ValueIcon name={value.icon} />
          <span className="truncate">{value.text}</span>
        </Clickable>
      );
    case "icon":
      return <IconGlyph value={value} />;
  }
}

/**
 * Draws checked data values (see parseDataValue). The one renderer for data
 * slots, so every layout and plugin shows them the same way.
 */
export function DataValues({
  values,
  layout = "row",
  className,
  onAction,
}: {
  values: DataValue[] | null | undefined;
  layout?: DataLayout;
  className?: string;
  /** Runs a value's actionId. Without it, values are not clickable. */
  onAction?: (actionId: string) => void;
}) {
  if (!values || values.length === 0) return null;
  return (
    <div
      className={cn(
        layout === "stack"
          ? "flex flex-col gap-2"
          : layout === "inline"
            ? "flex items-center"
            : "flex shrink-0 items-center gap-3",
        className,
      )}
      data-data-view={layout}
    >
      {values.map((value, index) => (
        <Part
          key={`${value.shape}-${index}`}
          value={value}
          layout={layout}
          onAction={onAction}
        />
      ))}
    </div>
  );
}
