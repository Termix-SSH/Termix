import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { Slot } from "radix-ui";

import { cn } from "@/lib/utils";
import { Spinner, useDelayedBusy } from "@/components/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/tooltip";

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
          "line-box bg-hover text-fg hover:bg-primary aria-expanded:bg-primary aria-pressed:bg-selected aria-pressed:text-selected-fg aria-checked:bg-selected aria-checked:text-selected-fg",
        primary:
          "line-box bg-primary font-strong text-primary-fg hover:bg-selected hover:text-selected-fg aria-expanded:bg-selected aria-expanded:text-selected-fg",
        danger:
          "line-box bg-content text-error hover:border-error hover:bg-error hover:text-content",
        ghost:
          "text-fg-dim hover:bg-hover hover:text-fg aria-expanded:bg-hover aria-expanded:text-fg aria-pressed:bg-selected aria-pressed:text-selected-fg",
        link: "h-auto px-0 text-link hover:underline",
        // Older names.
        default:
          "line-box bg-primary font-strong text-primary-fg hover:bg-selected hover:text-selected-fg aria-expanded:bg-selected aria-expanded:text-selected-fg",
        outline:
          "line-box bg-hover text-fg hover:bg-primary aria-expanded:bg-primary",
        secondary:
          "line-box bg-hover text-fg hover:bg-primary aria-expanded:bg-primary",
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

// eslint-disable-next-line react-refresh/only-export-components
export { Button, IconButton, buttonVariants };
