import { inlineSign } from "@/i18n/direction";
import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { Slot } from "radix-ui";

import { cn } from "@/lib/utils";
import { Spinner } from "@/components/spinner";
import { useDelayedBusy } from "@/components/use-delayed-busy";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/tooltip";
import { PlusIcon } from "@/components/icons";
import { useTranslation } from "react-i18next";

/**
 * Normal: a label with a line around it, on the hover color. Primary: the
 * one main button on a screen. Danger: red text until hovered. Ghost: no
 * box, for icon buttons in rows and tool rows. Link: looks like a link.
 * The older names map onto these so old screens keep working.
 */
const buttonVariants = cva(
  "relative inline-flex shrink-0 select-none items-center justify-center gap-1 whitespace-nowrap rounded-control text-normal font-normal outline-none disabled:pointer-events-none disabled:text-fg-dim aria-invalid:border-error [&_svg]:pointer-events-none [&_svg]:size-icon [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        normal:
          "line-box bg-hover text-fg hover:bg-primary hover:text-primary-fg aria-expanded:bg-primary aria-expanded:text-primary-fg aria-pressed:bg-selected aria-pressed:text-selected-fg aria-checked:bg-selected aria-checked:text-selected-fg",
        primary:
          "line-box bg-primary font-strong text-primary-fg disabled:text-primary-fg disabled:opacity-60 hover:bg-selected hover:text-selected-fg aria-expanded:bg-selected aria-expanded:text-selected-fg",
        danger:
          "line-box bg-content text-error hover:border-error hover:bg-error hover:text-content",
        ghost:
          "text-fg-dim hover:bg-hover hover:text-fg aria-expanded:bg-hover aria-expanded:text-fg aria-pressed:bg-selected aria-pressed:text-selected-fg",
        link: "text-link hover:underline",
        // Older names.
        default:
          "line-box bg-primary font-strong text-primary-fg disabled:text-primary-fg disabled:opacity-60 hover:bg-selected hover:text-selected-fg aria-expanded:bg-selected aria-expanded:text-selected-fg",
        outline:
          "line-box bg-hover text-fg hover:bg-primary hover:text-primary-fg aria-expanded:bg-primary aria-expanded:text-primary-fg",
        secondary:
          "line-box bg-hover text-fg hover:bg-primary hover:text-primary-fg aria-expanded:bg-primary aria-expanded:text-primary-fg",
        destructive:
          "line-box bg-content text-error hover:border-error hover:bg-error hover:text-content",
      },
      size: {
        normal: "h-control px-3 pointer-coarse:min-h-touch",
        icon: "size-control pointer-coarse:size-touch",
        // Older names; one control height now.
        default: "h-control px-3 pointer-coarse:min-h-touch",
        xs: "h-control px-2 pointer-coarse:min-h-touch",
        sm: "h-control px-2 pointer-coarse:min-h-touch",
        lg: "h-control px-3 pointer-coarse:min-h-touch",
        large: "h-control px-3 pointer-coarse:min-h-touch",
        "icon-xs": "size-control pointer-coarse:size-touch",
        "icon-sm": "size-control pointer-coarse:size-touch",
        "icon-lg": "size-control pointer-coarse:size-touch",
      },
    },
    // After the size, whose height and padding a link does not have.
    compoundVariants: [{ variant: "link", class: "h-auto px-0" }],
    defaultVariants: {
      variant: "normal",
      size: "normal",
    },
  },
);

type ButtonProps = React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean;
    /** Waiting on the click. Keeps its size; a spinner shows after 300 ms. */
    busy?: boolean;
  };

function Button({
  className,
  variant = "normal",
  size = "normal",
  asChild = false,
  busy = false,
  children,
  onClick,
  ...props
}: ButtonProps) {
  const Comp = asChild ? Slot.Root : "button";
  const spinning = useDelayedBusy(busy);
  return (
    <Comp
      data-slot="button"
      data-variant={variant}
      data-size={size}
      aria-busy={busy || undefined}
      className={cn(buttonVariants({ variant, size, className }))}
      onClick={busy ? (event) => event.preventDefault() : onClick}
      {...props}
    >
      {asChild ? (
        children
      ) : (
        <>
          <span
            className={cn(
              "inline-flex items-center justify-center gap-1",
              spinning && "invisible",
            )}
          >
            {children}
          </span>
          {spinning && (
            <span className="absolute inset-0 flex items-center justify-center">
              <Spinner />
            </span>
          )}
        </>
      )}
    </Comp>
  );
}

/**
 * A button that is only an icon. The label is required: it is the tooltip
 * and what a screen reader says.
 */
function IconButton({
  label,
  variant = "ghost",
  side,
  children,
  ...props
}: Omit<ButtonProps, "size" | "aria-label"> & {
  label: string;
  side?: "top" | "right" | "bottom" | "left";
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant={variant} size="icon" aria-label={label} {...props}>
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent side={side}>{label}</TooltipContent>
    </Tooltip>
  );
}

/**
 * The one add button, always the same plus icon. Normal: icon and text, for
 * action rows. Compact: icon only with a tooltip, for card headers, side
 * lists and other tight headers.
 */
function AddButton({
  label,
  compact,
  ...props
}: Omit<ButtonProps, "size" | "children" | "aria-label"> & {
  label?: string;
  compact?: boolean;
}) {
  const { t } = useTranslation();
  const text = label ?? t("common.add");
  if (compact) {
    return (
      <IconButton data-add-button="" label={text} {...props}>
        <PlusIcon />
      </IconButton>
    );
  }
  return (
    <Button data-add-button="" {...props}>
      <PlusIcon />
      <span>{text}</span>
    </Button>
  );
}

type GroupItem<T extends string> = {
  value: T;
  label: string;
  icon?: React.ReactNode;
  /** Show only the icon; the label becomes the tooltip. */
  iconOnly?: boolean;
  count?: number;
  title?: string;
  disabled?: boolean;
};

/**
 * Buttons joined into one rounded box with one line between items. With
 * `items` it is a one choice control (a segmented control); with children
 * it joins action buttons, like a split button.
 */
type ChoiceGroupProps<T extends string> = {
  value: T;
  onChange: (next: T) => void;
  items: readonly GroupItem<NoInfer<T>>[];
  label?: string;
  disabled?: boolean;
  className?: string;
  /** Switches views (tabs) instead of picking a value. Same look. */
  tabs?: boolean;
};

function ButtonGroup<T extends string>(
  props:
    | {
        value: T;
        onChange: (next: T) => void;
        items: readonly GroupItem<NoInfer<T>>[];
        label?: string;
        disabled?: boolean;
        className?: string;
        tabs?: boolean;
        children?: never;
      }
    | {
        label?: string;
        className?: string;
        children: React.ReactNode;
        items?: never;
      },
) {
  if (!props.items) {
    return (
      <div
        role="group"
        aria-label={props.label}
        data-slot="button-group"
        className={cn(
          "inline-flex w-fit max-w-full shrink-0 items-stretch overflow-x-auto scrollbar-none [&>*]:rounded-none [&>*:first-child]:rounded-s-control [&>*:last-child]:rounded-e-control [&>*:not(:first-child)]:border-s-0",
          props.className,
        )}
      >
        {props.children}
      </div>
    );
  }
  const { value, onChange, items, label, disabled, className, tabs } =
    props as ChoiceGroupProps<T>;
  const move = (event: React.KeyboardEvent, index: number) => {
    const step =
      event.key === "ArrowDown"
        ? 1
        : event.key === "ArrowUp"
          ? -1
          : event.key === "ArrowRight"
            ? inlineSign()
            : event.key === "ArrowLeft"
              ? -inlineSign()
              : 0;
    if (!step) return;
    event.preventDefault();
    for (let i = 1; i <= items.length; i++) {
      const next = items[(index + step * i + items.length) % items.length];
      if (next.disabled) continue;
      onChange(next.value);
      const group = (event.currentTarget as HTMLElement).parentElement;
      group
        ?.querySelector<HTMLElement>(`[data-value="${CSS.escape(next.value)}"]`)
        ?.focus();
      return;
    }
  };
  // With nothing chosen yet, the first one takes the keyboard.
  const chosen = items.some((item) => item.value === value);
  return (
    <div
      role={tabs ? "tablist" : "radiogroup"}
      aria-label={label}
      data-slot="button-group"
      className={cn(
        "inline-flex h-control w-fit max-w-full shrink-0 items-stretch overflow-x-auto scrollbar-none rounded-control line-box bg-hover pointer-coarse:min-h-touch",
        className,
      )}
    >
      {items.map((item, index) => {
        const active = item.value === value;
        const text = item.title ?? item.label;
        const button = (
          <button
            key={item.value}
            type="button"
            role={tabs ? "tab" : "radio"}
            aria-checked={tabs ? undefined : active}
            aria-selected={tabs ? active : undefined}
            data-state={active ? "active" : "inactive"}
            aria-label={item.iconOnly ? item.label : undefined}
            title={item.iconOnly ? undefined : item.title}
            data-value={item.value}
            tabIndex={active || (!chosen && index === 0) ? 0 : -1}
            disabled={disabled || item.disabled}
            onClick={() => onChange(item.value)}
            onKeyDown={(event) => move(event, index)}
            className={cn(
              "inline-flex shrink-0 items-center justify-center gap-1 whitespace-nowrap text-normal outline-none focus-visible:bg-hover focus-visible:text-fg disabled:text-fg-dim [&_svg]:size-icon [&_svg]:shrink-0",
              item.iconOnly ? "aspect-square" : "px-3",
              index > 0 && "line-s",
              active
                ? "bg-selected text-selected-fg"
                : "text-fg-dim hover:bg-primary hover:text-primary-fg",
            )}
          >
            {item.icon}
            {!item.iconOnly && <span>{item.label}</span>}
            {item.count !== undefined && (
              <span className="text-small tabular-nums">{item.count}</span>
            )}
          </button>
        );
        if (!item.iconOnly) return button;
        return (
          <Tooltip key={item.value}>
            <TooltipTrigger asChild>{button}</TooltipTrigger>
            <TooltipContent>{text}</TooltipContent>
          </Tooltip>
        );
      })}
    </div>
  );
}

// eslint-disable-next-line react-refresh/only-export-components
export { AddButton, Button, ButtonGroup, IconButton, buttonVariants };
